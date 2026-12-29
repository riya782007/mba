import { type Vision } from '@mba/ai';
import { z } from 'zod';

type External = Exclude<Vision, 'bedrock'>;
const platforms = {
  gemini: [
    'GEMINI_API_KEY',
    'GEMINI_MODEL',
    'gemini-3.5-flash',
    'https://generativelanguage.googleapis.com/v1beta/models/',
  ],
  deepseek: [
    'DEEPSEEK_API_KEY',
    'DEEPSEEK_MODEL',
    'deepseek-flash',
    'https://api.deepseek.com/chat/completions',
  ],
  openai: [
    'OPENAI_API_KEY',
    'OPENAI_MODEL',
    'gpt-5.4-mini',
    'https://api.openai.com/v1/chat/completions',
  ],
  groq: [
    'GROQ_API_KEY',
    'GROQ_VISION_MODEL',
    'qwen/qwen3.8-27b',
    'https://api.groq.com/openai/v1/chat/completions',
  ],
  meta: [
    'META_API_KEY',
    'META_MODEL',
    'Llama-4-Maverick-17B-128E-Instruct-FP8',
    'https://api.llama.com/compat/v1/chat/completions',
  ],
} as const;
export const externalOrder = Object.keys(platforms) as External[];
// Only the server selects a provider. Do not accept user-supplied keys, URLs,
// model IDs or redirects. Return public configuration without credentials.
export function externalConfig(p: External) {
  const env = process.env;
  if (
    env.AI_PROVIDER !== 'bedrock' ||
    env.AI_ALLOW_CROSS_REGION !== 'true' ||
    env.LABEL_EXTERNAL_AI !== 'true' ||
    env.LABEL_PROCESSING_APPROVED !== 'true'
  )
    return;
  const [name, modelName, fallback] = platforms[p];
  const key = env[name]?.trim();
  if (
    !key ||
    key.length < 12 ||
    /^(DISABLED_|REPLACE_|YOUR_)/i.test(key) ||
    /\s/.test(key)
  )
    return;
  const model = env[modelName]?.trim() || fallback;
  if (
    !/^[\w.-]+(?:\/[\w.-]+)?$/.test(model) ||
    model === 'off' ||
    model === key ||
    /^(?:sk-|gsk_|AIza|LLM_)/.test(model) ||
    (p === 'gemini' && model.includes('/'))
  )
    return;
  const price = Number(env['LABEL_' + p.toUpperCase() + '_PAISE_PER_MILLION']);
  // An unconfigured rate is unknown, not a zero-cost request.
  return {
    model,
    price:
      Number.isSafeInteger(price) && price > 0 && price <= 1000000000
        ? price
        : null,
  };
}

// Keep provider choice off the client. Keys are shared by this deployment.
// Never cache pictures, shop identifiers or model replies. Only temporarily
// skip service-wide failures on this warm instance, not bill-specific errors.
const retryAt = new Map<External, number>();
const priority = {
  bill: ['deepseek', 'gemini', 'groq'],
  dense: ['gemini', 'deepseek', 'openai'],
  question: ['groq', 'deepseek', 'meta', 'gemini', 'openai'],
  summary: ['deepseek', 'meta', 'gemini', 'groq', 'openai'],
} satisfies Record<string, External[]>;

export function candidates(
  task: keyof typeof priority,
  now = Date.now(),
): External[] {
  const photo = task === 'bill' || task === 'dense';
  const backups = photo
    ? (process.env.AI_PHOTO_ORDER ?? '')
        .toLowerCase()
        .split(/[,>\s]+/)
        .flatMap((name) => externalOrder.filter((p) => p === name))
    : [];
  const ordered = [
    ...new Set<External>([...priority[task], ...backups, ...externalOrder]),
  ].filter((p) => (retryAt.get(p) ?? 0) <= now && externalConfig(p));
  // Prefer lower operator-supplied blended rates between like-for-like
  // options. Unknown price never means free. Keep specialist escalation last.
  const [first, second] = ordered;
  if (
    first &&
    second &&
    priority[task].slice(0, 2).every((p) => ordered.includes(p))
  ) {
    const a = externalConfig(first)?.price,
      b = externalConfig(second)?.price;
    if (a != null && b != null && b < a)
      [ordered[0], ordered[1]] = [second, first];
  }
  return ordered;
}

export class ProviderFailure extends Error {
  constructor(readonly reason: string) {
    super('AI_PROVIDER_FAILED');
  }
}
const resultSchema = z.object({
  usageMetadata: z
    .object({ totalTokenCount: z.int().nonnegative().optional() })
    .optional(),
  usage: z
    .object({ total_tokens: z.int().nonnegative().optional() })
    .optional(),
  candidates: z
    .array(
      z.object({
        finishReason: z.string().optional(),
        content: z
          .object({
            parts: z
              .array(
                z.object({
                  thought: z.boolean().optional(),
                  text: z.string().optional(),
                }),
              )
              .default([]),
          })
          .optional(),
      }),
    )
    .optional(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z
          .object({
            content: z.string().nullish(),
            refusal: z.string().nullish(),
          })
          .optional(),
      }),
    )
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
});

// One HTTP call per recorded attempt. The caller authorises the shop,
// reserves its allowance and controls fallback. Do not log upstream bodies.
export async function invokeShopAi(
  p: External,
  input: {
    prompt: string;
    images?: string[];
    system?: string;
    maxTokens: number;
    signal: AbortSignal;
  },
) {
  const cfg = externalConfig(p);
  if (!cfg) throw new ProviderFailure('unavailable');
  const [name, , , endpoint] = platforms[p];
  const key = process.env[name]?.trim();
  if (!key) throw new ProviderFailure('unavailable');
  const gem = p === 'gemini',
    images = input.images ?? [],
    json = images.length > 0;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (gem) headers['x-goog-api-key'] = key;
  else headers.authorization = 'Bearer ' + key;
  const body = gem
    ? {
        ...(input.system
          ? { systemInstruction: { parts: [{ text: input.system }] } }
          : {}),
        contents: [
          {
            role: 'user',
            parts: [
              { text: input.prompt },
              ...images.map((data) => ({
                inlineData: { mimeType: 'image/jpeg', data },
              })),
            ],
          },
        ],
        generationConfig: {
          maxOutputTokens: input.maxTokens,
          ...(json ? { responseMimeType: 'application/json' } : {}),
        },
      }
    : {
        model: cfg.model,
        ...(p === 'deepseek' ? { thinking: { type: 'disabled' } } : {}),
        ...(p === 'openai'
          ? {
              store: false,
              ...(/^gpt-5/.test(cfg.model) ? { reasoning_effort: 'low' } : {}),
            }
          : {}),
        ...(p === 'groq' && cfg.model.startsWith('qwen/')
          ? { reasoning_format: 'hidden' }
          : {}),
        ...(json && p !== 'meta'
          ? { response_format: { type: 'json_object' } }
          : {}),
        ...(p === 'deepseek' || p === 'meta'
          ? { max_tokens: input.maxTokens }
          : { max_completion_tokens: input.maxTokens }),
        messages: [
          ...(input.system ? [{ role: 'system', content: input.system }] : []),
          {
            role: 'user',
            content: images.length
              ? [
                  { type: 'text', text: input.prompt },
                  ...images.map((data) => ({
                    type: 'image_url',
                    image_url: { url: 'data:image/jpeg;base64,' + data },
                  })),
                ]
              : input.prompt,
          },
        ],
      };
  const res = await fetch(
    gem
      ? endpoint + encodeURIComponent(cfg.model) + ':generateContent'
      : endpoint,
    {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify(body),
      signal: input.signal,
    },
  );
  if (!res.ok) {
    const backoff = [401, 402, 403, 404].includes(res.status)
      ? 300
      : res.status === 429
        ? 60
        : res.status >= 500
          ? 20
          : 0;
    if (backoff) retryAt.set(p, Date.now() + backoff * 1000);
    await res.body?.cancel().catch(() => undefined);
    const reasons: Record<number, string> = {
      400: 'request_refused',
      401: 'key_rejected',
      403: 'key_rejected',
      402: 'out_of_credit_or_busy',
      404: 'model_not_found',
      408: 'timed_out',
      422: 'request_refused',
      429: 'out_of_credit_or_busy',
    };
    throw new ProviderFailure(reasons[res.status] ?? 'provider_down');
  }
  retryAt.delete(p);
  const parsed = resultSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new ProviderFailure('unreadable_reply');
  const answer = parsed.data,
    choice = answer.choices?.[0],
    candidate = answer.candidates?.[0];
  if (
    choice?.message?.refusal ||
    choice?.finish_reason === 'content_filter' ||
    answer.promptFeedback?.blockReason ||
    (candidate?.finishReason &&
      !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason))
  )
    throw new ProviderFailure('blocked');
  const text = gem
    ? candidate?.content?.parts
        .filter((x) => !x.thought)
        .map((x) => x.text ?? '')
        .join('')
    : choice?.message?.content;
  if (
    !text?.trim() ||
    candidate?.finishReason === 'MAX_TOKENS' ||
    choice?.finish_reason === 'length'
  )
    throw new ProviderFailure('unreadable_reply');
  return {
    text,
    tokens:
      answer.usageMetadata?.totalTokenCount ?? answer.usage?.total_tokens ?? 0,
  };
}
