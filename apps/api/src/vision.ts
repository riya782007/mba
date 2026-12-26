import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  AiError,
  type Attempt,
  billDraft,
  createVercelAwsCredentials,
  flash,
  invokeBedrockVision,
  probe,
  readBill,
  type Vision,
} from '@mba/ai';
import type { LabelCommand } from '@mba/labels';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import { v7 } from 'uuid';
import { z } from 'zod';

import { AccountProblem } from './errors';
import type { Shop } from './purchases';
import { audit } from './shop';

type Run = <T>(work: (s: Shop) => Promise<T>) => Promise<T>;
type Config = { model: string; key: string; price: number };
// https://ai.google.dev/api/models#method:-models.list
// https://ai.google.dev/api/generate-content#method:-models.generatecontent
// https://platform.openai.com/docs/api-reference/chat/create
// https://console.groq.com/docs/vision
const google = 'https://generativelanguage.googleapis.com/v1beta/models';
// https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html
const credentials = createVercelAwsCredentials();
const client = new S3Client({
  region: process.env.AWS_REGION || 'ap-south-1',
  ...(credentials ? { credentials } : {}),
});
// Readers that refused (no access, no credit, down) rest for a few minutes so
// the next bill does not wait on them again. Per server instance, in memory.
const REST_MS = 5 * 60000;
const resting = new Map<Vision, number>();
const fail = (code: string, status = 503): never => {
  throw new AccountProblem(status, code);
};
const rungnnaKey = {
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
  meta: 'META_API_KEY',
  groq: 'GROQ_API_KEY',
} as const;
const rungnnaDefaultPrice = {
  openai: 10000,
  gemini: 3000,
  meta: 4000,
  groq: 5000,
} as const;

function boundedMs(raw: string | undefined, fallback: number) {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 5000 && n <= 280000 ? n : fallback;
}

export function normalizeMetaKey(raw: string): string {
  const t = raw.trim();
  const match = /^LLM_([0-9]+)_(.+)$/.exec(t);
  return match ? `LLM|${match[1]}|${match[2]}` : t;
}

export function resolveVisionOrder(): Vision[] {
  const custom = (process.env.AI_PHOTO_ORDER ?? '')
    .toLowerCase()
    .split(/[\s,>]+/)
    .filter(
      (x): x is 'openai' | 'gemini' | 'meta' | 'groq' =>
        x === 'openai' || x === 'gemini' || x === 'meta' || x === 'groq',
    );
  const ordered = [
    ...new Set([
      ...(custom.length
        ? custom
        : (['openai', 'gemini', 'meta', 'groq'] as const)),
      'openai' as const,
      'gemini' as const,
      'meta' as const,
      'groq' as const,
    ]),
  ];
  return process.env.AI_PROVIDER === 'bedrock'
    ? ['bedrock', ...ordered]
    : ordered;
}

export function configuration(p: Vision): Config | undefined {
  if (p === 'bedrock') {
    if (process.env.AI_PROVIDER !== 'bedrock') return;
    const model =
      process.env.AI_TEXT_MODEL_ID?.trim() ||
      'in.anthropic.claude-haiku-4-5-20251001-v1:0';
    const price = Number(process.env.LABEL_BEDROCK_PAISE_PER_MILLION ?? 12000);
    if (!Number.isSafeInteger(price) || price < 1 || price > 1000000000) return;
    return { key: 'oidc', model, price };
  }
  // As in rungnna, a provider's key is enough to switch it on. The owner's
  // consent in Labels settings still decides whether a shop's bills are sent.
  // Any of these set to false switches every outside provider off at once.
  const off = (name: string) =>
    process.env[name]?.trim().toLowerCase() === 'false';
  if (
    off('LABEL_EXTERNAL_AI') ||
    off('AI_ALLOW_CROSS_REGION') ||
    off('LABEL_PROCESSING_APPROVED')
  )
    return;
  const prefix = 'LABEL_' + p.toUpperCase() + '_';
  const explicitKey = process.env[prefix + 'KEY']?.trim();
  if (explicitKey) {
    const model =
      p === 'gemini' ? 'auto' : process.env[prefix + 'MODEL']?.trim();
    const price = Number(process.env[prefix + 'PAISE_PER_MILLION']);
    if (
      !model ||
      !Number.isSafeInteger(price) ||
      price < 1 ||
      price > 1000000000
    )
      return;
    return {
      key: p === 'meta' ? normalizeMetaKey(explicitKey) : explicitKey,
      model,
      price,
    };
  }
  const rawKey =
    p === 'meta'
      ? (process.env.META_API_KEY ?? process.env.LLAMA_API_KEY)?.trim()
      : process.env[rungnnaKey[p]]?.trim();
  if (!rawKey) return;
  const key = p === 'meta' ? normalizeMetaKey(rawKey) : rawKey;
  let model: string;
  if (p === 'gemini') {
    model = process.env.GEMINI_MODEL?.trim() || 'auto';
  } else if (p === 'openai') {
    model = process.env.OPENAI_MODEL?.trim() || 'gpt-5.4-mini';
  } else if (p === 'meta') {
    model =
      process.env.META_MODEL?.trim() ||
      'Llama-4-Maverick-17B-128E-Instruct-FP8';
  } else {
    const rawGroq = (process.env.GROQ_VISION_MODEL ?? '').trim();
    if (rawGroq.toLowerCase() === 'off') return;
    model = rawGroq || 'qwen/qwen3.8-27b';
  }
  const price = Number(
    process.env[prefix + 'PAISE_PER_MILLION'] ?? rungnnaDefaultPrice[p],
  );
  if (!Number.isSafeInteger(price) || price < 1 || price > 1000000000) return;
  return { key, model, price };
}
export async function cleanPhoto(data: string) {
  const image = sharp(Buffer.from(data, 'base64'), {
    limitInputPixels: 16000000,
    failOn: 'error',
  });
  const meta = await image.metadata();
  if (
    !['png', 'jpeg', 'webp'].includes(meta.format) ||
    (meta.pages && meta.pages > 1) ||
    meta.height < 100 ||
    meta.width < 100
  )
    throw new Error('INVALID_PHOTO');
  return image
    .rotate()
    .resize(2400, 3200, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
}
const response = z.object({
  usage: z.object({ total_tokens: z.int().nonnegative() }).optional(),
  usageMetadata: z
    .object({ totalTokenCount: z.int().nonnegative() })
    .optional(),
  candidates: z
    .array(
      z.object({
        content: z
          .object({ parts: z.array(z.object({ text: z.string() })) })
          .optional(),
      }),
    )
    .optional(),
  choices: z
    .array(z.object({ message: z.object({ content: z.string().nullable() }) }))
    .optional(),
});
export function parseAiJson(text: string | null | undefined): unknown {
  if (!text) return null;
  const trimmed = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = (fenced?.[1] ?? trimmed).trim();
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as unknown;
      } catch {
        return null;
      }
    }
    return null;
  }
}
export function paidAllowance(configLimit: number) {
  const serverCap = Math.max(
    1,
    Math.min(10000, Number(process.env.AI_PAID_MONTHLY_LIMIT ?? 300) || 300),
  );
  return configLimit > 0 ? Math.min(configLimit, serverCap) : serverCap;
}
export async function dispatch(
  { provider, image, contextImage, prompt, json }: Attempt,
  c: Config,
  signal: AbortSignal,
) {
  if (provider === 'bedrock') {
    const out = await invokeBedrockVision({
      imageBase64: image,
      contextImageBase64: contextImage,
      prompt,
      signal,
    });
    return { tokens: out.tokens, body: parseAiJson(out.text) };
  }
  const gem = provider === 'gemini';
  const images = contextImage ? [contextImage, image] : [image];
  const url = gem
    ? google + '/' + c.model + ':generateContent'
    : (provider === 'openai'
        ? 'https://api.openai.com/v1'
        : provider === 'meta'
          ? 'https://api.llama.com/compat/v1'
          : 'https://api.groq.com/openai/v1') + '/chat/completions';
  const body: Record<string, unknown> = gem
    ? {
        contents: [
          {
            parts: [
              { text: prompt },
              ...images.map((d) => ({
                inlineData: { mimeType: 'image/jpeg', data: d },
              })),
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          maxOutputTokens: 8000,
        },
      }
    : {
        model: c.model,
        ...(json ? { response_format: { type: 'json_object' } } : {}),
        ...(provider === 'groq' ? { temperature: 0.2 } : {}),
        ...(provider === 'groq' && json && /^qwen\//i.test(c.model)
          ? { reasoning_format: 'hidden' }
          : {}),
        ...(provider === 'openai' && /^(gpt-5|o\d)/i.test(c.model)
          ? { reasoning_effort: process.env.OPENAI_REASONING?.trim() || 'low' }
          : {}),
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              ...images.map((d) => ({
                type: 'image_url',
                image_url: { url: 'data:image/jpeg;base64,' + d },
              })),
            ],
          },
        ],
        max_completion_tokens: 8000,
      };
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (gem) headers['x-goog-api-key'] = c.key;
  else headers.authorization = 'Bearer ' + c.key;
  const post = (payload: Record<string, unknown>) =>
    fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers,
      body: JSON.stringify(payload),
    });
  let res = await post(body);
  if (!res.ok) {
    const failed = (status: number) => ({
      tokens: 0,
      body: null,
      reason: httpReason(status),
    });
    const errText = await res.text().catch(() => '');
    if (
      provider === 'groq' &&
      res.status === 400 &&
      /reasoning_format|reasoning_effort|response_format|json/i.test(errText)
    ) {
      return { tokens: 0, body: 'unsupported' };
    }
    if (
      provider === 'openai' &&
      res.status === 400 &&
      /reasoning_effort|response_format/i.test(errText)
    ) {
      const stripped = { ...body };
      delete stripped.reasoning_effort;
      delete stripped.response_format;
      res = await post(stripped);
      if (!res.ok) return failed(res.status);
    } else {
      return failed(res.status);
    }
  }
  const value = response.parse(await res.json()),
    tokens =
      value.usageMetadata?.totalTokenCount ?? value.usage?.total_tokens ?? 0;
  const text = gem
    ? value.candidates?.[0]?.content?.parts[0]?.text
    : value.choices?.[0]?.message.content;
  return { tokens, body: parseAiJson(text), reason: undefined };
}
/** A short, document-free reason a provider call failed, for the provider
 * test and server logs. Never includes the bill or the provider's reply. */
export function httpReason(status: number): string {
  if (status === 401 || status === 403) return 'key_rejected';
  if (status === 404) return 'model_not_found';
  if (status === 429) return 'out_of_credit_or_busy';
  if (status === 400 || status === 422) return 'request_refused';
  if (status >= 500) return 'provider_down';
  return 'http_' + status;
}
function consent(s: Shop) {
  if (s.level !== 'full' || !s.config.consent)
    return fail('AI_CONSENT_REQUIRED', 403);
}
async function reserve(s: Shop, p: Vision, model: string) {
  consent(s);
  const { org, user, tx } = s;
  const period = (
    await tx.execute<{ trial: boolean; used: number }>(sql`
 with entitlement as (select source,starts_at from shop_entitlement where feature='ai_labels' and revoked_at is null and starts_at<=now() and ends_at>now() order by (source='trial'),starts_at limit 1)
 select source='trial' as trial,(select count(*)::int from ai_call where created_at>=case when source='trial' then starts_at else date_trunc('month',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' end) as used from entitlement`)
  ).rows[0];
  if (
    !period ||
    period.used >= (period.trial ? 30 : paidAllowance(s.config.paidLimit))
  )
    return fail('AI_ALLOWANCE_EXHAUSTED', 429);
  const id = v7();
  await tx.execute(
    sql`insert into ai_call(id,org_id,created_by,provider,model,status)values(${id},${org},${user},${p},${model},'pending')`,
  );
  await tx.execute(
    sql`insert into usage_event(id,org_id,created_by,metric,units,provider)values(${id},${org},${user},'ai',1,${p})`,
  );
  return id;
}
async function vision(
  run: Run,
  image: Buffer,
  expected: number,
  test: boolean,
) {
  const ready = resolveVisionOrder().filter((p) => configuration(p)),
    awake = ready.filter((p) => (resting.get(p) ?? 0) <= Date.now()),
    // A reader that refused recently rests, unless every reader is resting.
    enabled = awake.length ? awake : ready,
    deadline = boundedMs(process.env.AI_DEADLINE_MS, 75000),
    signal = AbortSignal.timeout(deadline),
    // One slow provider must not use up the whole reading time.
    perProvider = boundedMs(process.env.AI_PROVIDER_TIMEOUT_MS, 25000);
  const reasons: Partial<Record<Vision, string>> = {};
  let model: string | undefined;
  const send = async (a: Attempt) => {
    const cfg = configuration(a.provider);
    if (!cfg) return null;
    // A reader that timed out or refused on this bill is not asked again for it.
    const before = reasons[a.provider];
    if (before && before !== 'unreadable_reply') return null;
    if (signal.aborted) return fail('AI_TIMEOUT', 504);
    const call = async (discover: boolean) => {
      const id = await run((s) =>
        reserve(s, a.provider, discover ? 'models.list' : cfg.model),
      );
      const start = Date.now();
      let tokens = 0,
        body: unknown = null,
        ok = false;
      const attemptSignal = AbortSignal.any([
        signal,
        AbortSignal.timeout(perProvider),
      ]);
      try {
        if (discover) {
          const res = await fetch(google, {
            headers: { 'x-goog-api-key': cfg.key },
            signal: attemptSignal,
            redirect: 'error',
          });
          if (!res.ok) reasons[a.provider] = httpReason(res.status);
          const list = z
            .object({ models: z.array(z.object({ name: z.string() })) })
            .parse(await res.json());
          model = flash(list.models.map((m) => m.name));
          ok = !!model;
        } else {
          const result = await dispatch(a, cfg, attemptSignal);
          tokens = result.tokens;
          body = result.body;
          ok = billDraft.safeParse(body).success;
          reasons[a.provider] = ok
            ? undefined
            : (result.reason ??
              (body === 'unsupported' ? undefined : 'unreadable_reply'));
        }
      } catch (error) {
        /* Never propagate or log upstream documents. */
        reasons[a.provider] = attemptSignal.aborted
          ? 'timed_out'
          : error instanceof AiError && a.provider === 'bedrock'
            ? 'access_refused'
            : 'network_error';
      }
      const why = reasons[a.provider];
      if (!ok && why && why !== 'timed_out' && why !== 'unreadable_reply')
        resting.set(a.provider, Date.now() + REST_MS);
      if (ok) resting.delete(a.provider);
      if (!ok && reasons[a.provider])
        process.stderr.write(
          'AI provider ' +
            a.provider +
            ' (' +
            (discover ? 'models.list' : cfg.model) +
            ') failed: ' +
            reasons[a.provider] +
            '\n',
        );
      const ms = Date.now() - start,
        cost = Number(
          (BigInt(tokens) * BigInt(cfg.price) + 999999n) / 1000000n,
        );
      await run(async ({ tx }) => {
        await tx.execute(
          sql`update ai_call set status=${ok ? 'ok' : 'failed'},tokens=${tokens},ms=${ms},cost_paise=${cost} where id=${id}`,
        );
        await tx.execute(
          sql`update usage_event set cost_paise=${cost} where id=${id}`,
        );
      });
      if (signal.aborted) return fail('AI_TIMEOUT', 504);
      return body;
    };
    if (a.provider === 'gemini') {
      if (cfg.model === 'auto') {
        if (!model) await call(true);
        model ??= process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash';
        cfg.model = model;
      }
    }
    return call(false);
  };
  if (!enabled.length) return fail('AI_UNAVAILABLE');
  const data = image.toString('base64');
  if (test) {
    const result = await probe(enabled, send, data);
    // true when the provider read the sample bill, otherwise why it didn't.
    return Object.fromEntries(
      Object.entries(result).map(([p, ok]) => [
        p,
        ok ? true : (reasons[p as Vision] ?? 'wrong_answer'),
      ]),
    );
  }
  const { width, height } = await sharp(image).metadata();
  const stripCount = height > width * 1.8 ? 3 : 2;
  const overlap = Math.floor(height * 0.15);
  const step = Math.floor(height / stripCount);
  const strips = await Promise.all(
    Array.from({ length: stripCount }, (_, i) => {
      const top = Math.max(0, i * step - (i > 0 ? overlap : 0));
      const bottom =
        i === stripCount - 1
          ? height
          : Math.min(height, (i + 1) * step + overlap);
      return sharp(image)
        .extract({
          width,
          height: Math.max(1, bottom - top),
          left: 0,
          top,
        })
        .jpeg()
        .toBuffer()
        .then((b) => b.toString('base64'));
    }),
  );
  try {
    return await readBill({ image: data, strips, expected }, enabled, send);
  } catch (err) {
    if (err instanceof AccountProblem) throw err;
    return fail(
      err instanceof Error && /^AI_[A-Z_]+$/.test(err.message)
        ? err.message
        : 'AI_UNAVAILABLE',
    );
  }
}
export async function photos(
  x: LabelCommand,
  run: Run,
  key: string,
  hash: string,
) {
  if (
    x.action === 'photo' ||
    x.action === 'read' ||
    x.action === 'upload' ||
    x.action === 'probe' ||
    x.action === 'keep'
  ) {
    const bucket =
      process.env.LABEL_PRIVATE_BUCKET ?? process.env.MBA_FILES_BUCKET;
    const inline = x.action === 'read' && !x.id ? x.data : undefined;
    if (x.action === 'read' && !x.id && !x.data)
      return fail('INVALID_PHOTO', 422);
    const id =
      x.action === 'upload' || x.action === 'probe' || inline
        ? v7()
        : (x.id as string);
    let kept = false;
    const ref = await run(async (s) => {
      const { org, user, tx } = s;
      if (x.action === 'read' || x.action === 'probe') consent(s);
      if (x.action !== 'probe' && !inline && !bucket)
        return fail('STORAGE_UNAVAILABLE');
      const object = 'org/' + org.toLowerCase() + '/bills/' + id + '.jpg';
      if (x.action !== 'photo') {
        if (
          !(
            await tx.execute(
              sql`insert into idempotency_record(org_id,user_id,key,request_hash,response_status,response_body)values(${org},${user},${key},${hash},202,'{}') on conflict do nothing`,
            )
          ).rowCount
        )
          return fail('ALREADY_REQUESTED', 409);
        await audit(s, 'labels.' + x.action, id, {}, org);
      }
      if (x.action === 'upload')
        await tx.execute(
          sql`insert into purchase_photo(id,org_id,created_by,object_key,expires_at,keep,ready)values(${id},${org},${user},${object},now()+interval '90 days',false,false)`,
        );
      else if (x.action !== 'probe' && !inline) {
        const current = (
          await tx.execute<{ keep: boolean }>(
            sql`select keep from purchase_photo where id=${id} and object_key=${object} and ready and (keep or expires_at>now()) for update`,
          )
        ).rows[0];
        if (!current) return fail('PHOTO_UNAVAILABLE', 404);
        kept = current.keep;
        if (x.action === 'keep')
          await tx.execute(
            sql`update purchase_photo set keep=${x.keep},updated_at=now(),updated_by=${user},version=version+1 where id=${id}`,
          );
      }
      return { Bucket: bucket, Key: object };
    });
    if (x.action === 'keep') return { ok: true };
    if (inline)
      return vision(
        run,
        await cleanPhoto(inline).catch(() => fail('INVALID_PHOTO', 422)),
        x.action === 'read' ? x.expected : 0,
        false,
      );
    if (x.action === 'probe') {
      const sample = await sharp(
        Buffer.from(
          '<svg width="420" height="120" xmlns="http://www.w3.org/2000/svg"><rect width="420" height="120" fill="white"/><text x="10" y="65" font-size="22">1 Ring   2 pcs   Rs 100   Rs 200</text></svg>',
        ),
      )
        .jpeg()
        .toBuffer();
      return vision(run, sample, 1, true);
    }
    if (x.action === 'upload') {
      const data = await cleanPhoto(x.data).catch(() =>
        fail('INVALID_PHOTO', 422),
      );
      await client
        .send(
          new PutObjectCommand({
            ...ref,
            ContentType: 'image/jpeg',
            Body: data,
            ServerSideEncryption: 'AES256',
          }),
        )
        .catch(() => fail('STORAGE_UNAVAILABLE'));
      await run(async ({ tx }) => {
        await tx.execute(
          sql`update purchase_photo set ready=true where id=${id}`,
        );
      });
      return { id };
    }
    const command = new GetObjectCommand(ref);
    if (x.action === 'photo')
      return {
        keep: kept,
        url: await getSignedUrl(client, command, { expiresIn: 120 }),
      };
    const object = await client
      .send(command)
      .catch(() => fail('STORAGE_UNAVAILABLE'));
    if (!object.Body) return fail('STORAGE_UNAVAILABLE');
    return vision(
      run,
      Buffer.from(await object.Body.transformToByteArray()),
      x.expected,
      false,
    );
  }
  return undefined;
}
