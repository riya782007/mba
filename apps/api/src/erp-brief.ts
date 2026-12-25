import {
  type AiAccessLevel,
  AiError,
  createAiProvider,
  loadAiConfig,
} from '@mba/ai';
import type { ErpCommand } from '@mba/contracts';
import {
  type BriefFact,
  briefFacts,
  keepsToFacts,
  type ManagementDashboard,
} from '@mba/erp-core';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { report } from './erp-reports';
import { type Ctx, rows } from './erp-stock';

// The dashboard's plain-words summary. The facts are always worked out from
// the figures here; on request an AI model rewrites them as a short note.
// The model sees only those facts (totals, percentages and store codes,
// never customers), and its note is shown only if every figure in it comes
// from the facts.

type Cmd = Extract<ErpCommand, { action: 'dashboardBrief' }>;
const DAILY_LIMIT = 40;
const TIMEOUT_MS = 12000;

const SYSTEM = [
  'You write a short note for a shop owner about their business for the period, from the facts given.',
  'Use only these facts and their figures, exactly as written. Do not add numbers, reasons, forecasts or advice the facts do not state.',
  'Write 2 to 4 plain sentences, most important first: one paragraph, no headings, lists or markdown.',
].join(' ');

type Written = { text: string; provider: string } | null;

async function gemini(key: string, prompt: string, signal: AbortSignal) {
  const env = process.env.GEMINI_MODEL?.trim();
  const model = env && env !== 'auto' ? env : 'gemini-3.5-flash';
  // https://ai.google.dev/api/generate-content#method:-models.generatecontent
  const res = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' +
      model +
      ':generateContent',
    {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 400, temperature: 0.2 },
      }),
    },
  );
  if (!res.ok) return null;
  const body = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  return (
    body.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim() || null
  );
}

async function openai(key: string, prompt: string, signal: AbortSignal) {
  // https://platform.openai.com/docs/api-reference/chat/create
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer ' + key,
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL?.trim() || 'gpt-5.4-mini',
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: prompt },
      ],
      max_completion_tokens: 400,
    }),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  return body.choices?.[0]?.message?.content?.trim() || null;
}

/** Bedrock in India when configured; Gemini or OpenAI only with the founder's cross-region opt-in. */
async function write(
  facts: BriefFact[],
  language: 'en' | 'hi',
  level: AiAccessLevel,
): Promise<Written> {
  const prompt =
    (language === 'hi'
      ? 'Write the note in simple Hindi in Devanagari script. Keep every figure exactly as given.\n\n'
      : 'Write the note in simple English.\n\n') +
    'Facts:\n' +
    facts.map((f) => '- ' + f.en).join('\n');
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    if (process.env.AI_PROVIDER === 'bedrock') {
      const out = await createAiProvider(loadAiConfig()).generate({
        accessLevel: level,
        dataClass: 'full',
        system: SYSTEM,
        messages: [{ role: 'user', text: prompt }],
        maxTokens: 400,
        temperature: 0.2,
        signal,
      });
      return out.text ? { text: out.text, provider: 'bedrock' } : null;
    }
    if (process.env.AI_ALLOW_CROSS_REGION !== 'true') return null;
    const g = process.env.GEMINI_API_KEY?.trim();
    if (g) {
      const text = await gemini(g, prompt, signal);
      return text ? { text, provider: 'gemini' } : null;
    }
    const o = process.env.OPENAI_API_KEY?.trim();
    if (o) {
      const text = await openai(o, prompt, signal);
      return text ? { text, provider: 'openai' } : null;
    }
    return null;
  } catch (e) {
    // Never log the facts or the model's reply: they hold the shop's figures.
    if (
      !(e instanceof AiError) &&
      !(e instanceof Error && e.name === 'TimeoutError')
    )
      console.error('dashboard brief', e instanceof Error ? e.name : 'error');
    return null;
  }
}

export async function dashboardBrief(c: Ctx, x: Cmd) {
  const d = (await report(c, {
    action: 'report',
    kind: 'dashboard',
    unit: x.unit,
    from: x.from,
    to: x.to,
    by: 'day',
  })) as ManagementDashboard;
  const waiting =
    (
      await rows<{ n: number }>(
        c.tx,
        sql`select count(*)::int n from erp_channel_sale where status='failed'`,
      )
    )[0]?.n ?? 0;
  const facts = briefFacts(d, { waiting });
  const base = {
    facts,
    summary: null as string | null,
    by: null as string | null,
  };
  if (!x.ai) return base;
  if (!d.hasActivity) return { ...base, problem: 'NOTHING_TO_SUMMARISE' };
  const level = (
    await rows<{ level: AiAccessLevel }>(
      c.tx,
      sql`select ai_access_level level from organization where id=${c.org}`,
    )
  )[0]?.level;
  if (level !== 'full') return { ...base, problem: 'AI_OFF' };
  const used =
    (
      await rows<{ n: number }>(
        c.tx,
        sql`select count(*)::int n from usage_event where metric='ai_brief' and created_at>now()-interval '1 day'`,
      )
    )[0]?.n ?? 0;
  if (used >= DAILY_LIMIT) return { ...base, problem: 'AI_DAILY_LIMIT' };
  const written = await write(facts, x.language, level);
  if (!written) return { ...base, problem: 'AI_UNAVAILABLE' };
  await c.tx.execute(
    sql`insert into usage_event(id,org_id,created_by,metric,units,provider)values(${v7()},${c.org},${c.user},'ai_brief',1,${written.provider})`,
  );
  const text = written.text.replace(/\s+/g, ' ').trim().slice(0, 900);
  if (!keepsToFacts(text, facts)) return { ...base, problem: 'AI_OFF_FACTS' };
  return { ...base, summary: text, by: written.provider };
}
