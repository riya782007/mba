import { createSign } from 'node:crypto';

import { type Vision } from '@mba/ai';
import { getVercelOidcToken } from '@vercel/oidc';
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
  // Gemini through Google Cloud, paid from the project's Cloud credit.
  // Signs in with a service account, never an API key.
  vertex: [
    'VERTEX_CREDENTIALS',
    'VERTEX_MODEL',
    'gemini-3.5-flash',
    'https://aiplatform.googleapis.com/v1/',
  ],
} as const;

// A Google service account key, as JSON or base64 JSON. Only the server reads it.
const serviceAccount = z.object({
  type: z.literal('service_account'),
  project_id: z.string().regex(/^[a-z][a-z0-9-]{4,29}$/),
  client_email: z.email(),
  private_key: z.string().includes('PRIVATE KEY'),
  token_uri: z.literal('https://oauth2.googleapis.com/token').optional(),
});
function vertexAccount() {
  const raw = process.env.VERTEX_CREDENTIALS?.trim();
  if (!raw || /^(DISABLED_|REPLACE_|YOUR_)/i.test(raw)) return;
  let text = raw;
  if (!raw.startsWith('{'))
    try {
      text = Buffer.from(raw, 'base64').toString('utf8');
    } catch {
      return;
    }
  try {
    const parsed = serviceAccount.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return;
  }
}
// Keyless sign-in: Vercel's own token, exchanged with Google for a short
// access token of the service account. Nothing secret is stored.
function vertexFederation() {
  const env = process.env;
  const audience = env.VERTEX_WIF_AUDIENCE?.trim(),
    account = env.VERTEX_SERVICE_ACCOUNT?.trim(),
    project = env.VERTEX_PROJECT?.trim();
  if (
    !audience ||
    !/^\/\/iam\.googleapis\.com\/projects\/\d+\/locations\/global\/workloadIdentityPools\/[\w-]+\/providers\/[\w-]+$/.test(
      audience,
    ) ||
    !account ||
    !/^[\w-]+@[\w-]+\.iam\.gserviceaccount\.com$/.test(account) ||
    !project ||
    !/^[a-z][a-z0-9-]{4,29}$/.test(project)
  )
    return;
  return { audience, account, project };
}
// On Google Cloud Run the service's own account signs in; no exchange needed.
function vertexNative() {
  const project = process.env.VERTEX_PROJECT?.trim();
  return process.env.K_SERVICE &&
    project &&
    /^[a-z][a-z0-9-]{4,29}$/.test(project)
    ? { project }
    : undefined;
}
function vertexProject() {
  return (
    vertexAccount()?.project_id ??
    vertexFederation()?.project ??
    vertexNative()?.project
  );
}
async function vertexNativeAccess(signal: AbortSignal) {
  if (
    vertexToken?.who === 'cloud-run' &&
    vertexToken.until > Date.now() + 60000
  )
    return vertexToken.value;
  const res = await fetch(
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    { headers: { 'Metadata-Flavor': 'Google' }, signal },
  );
  const body = z
    .object({ access_token: z.string().min(10), expires_in: z.number() })
    .safeParse(await res.json().catch(() => null));
  if (!res.ok || !body.success) {
    retryAt.set('vertex', Date.now() + 300000);
    throw new ProviderFailure('key_rejected');
  }
  vertexToken = {
    value: body.data.access_token,
    until: Date.now() + body.data.expires_in * 1000,
    who: 'cloud-run',
  };
  return vertexToken.value;
}
function vertexLocation() {
  const loc = process.env.VERTEX_LOCATION?.trim() || 'global';
  return /^(global|[a-z]+-[a-z]+\d)$/.test(loc) ? loc : undefined;
}
// One short-lived access token per warm instance, renewed a minute early.
let vertexToken: { value: string; until: number; who: string } | undefined;
async function vertexFederatedAccess(
  wif: NonNullable<ReturnType<typeof vertexFederation>>,
  signal: AbortSignal,
) {
  if (
    vertexToken &&
    vertexToken.who === wif.account &&
    vertexToken.until > Date.now() + 60000
  )
    return vertexToken.value;
  const refuse = (): never => {
    retryAt.set('vertex', Date.now() + 300000);
    throw new ProviderFailure('key_rejected');
  };
  let subjectToken: string;
  try {
    subjectToken = await getVercelOidcToken();
  } catch {
    // Not running on Vercel, or OIDC is off for this project.
    throw new ProviderFailure('unavailable');
  }
  const sts = await fetch('https://sts.googleapis.com/v1/token', {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
      audience: wif.audience,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
      subjectToken,
      subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
    }),
    signal,
  });
  const federated = z
    .object({ access_token: z.string().min(10) })
    .safeParse(await sts.json().catch(() => null));
  if (!sts.ok || !federated.success) return refuse();
  const res = await fetch(
    'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' +
      encodeURIComponent(wif.account) +
      ':generateAccessToken',
    {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + federated.data.access_token,
      },
      body: JSON.stringify({
        scope: ['https://www.googleapis.com/auth/cloud-platform'],
      }),
      signal,
    },
  );
  const issued = z
    .object({ accessToken: z.string().min(10), expireTime: z.string() })
    .safeParse(await res.json().catch(() => null));
  const until = issued.success ? Date.parse(issued.data.expireTime) : NaN;
  if (!res.ok || !issued.success || !Number.isFinite(until)) return refuse();
  vertexToken = { value: issued.data.accessToken, until, who: wif.account };
  return vertexToken.value;
}
async function vertexAccess(signal: AbortSignal) {
  const sa = vertexAccount();
  if (!sa) {
    const wif = vertexFederation();
    if (wif) return vertexFederatedAccess(wif, signal);
    if (vertexNative()) return vertexNativeAccess(signal);
    throw new ProviderFailure('unavailable');
  }
  if (
    vertexToken &&
    vertexToken.who === sa.client_email &&
    vertexToken.until > Date.now() + 60000
  )
    return vertexToken.value;
  const now = Math.floor(Date.now() / 1000);
  const part = (x: object) =>
    Buffer.from(JSON.stringify(x)).toString('base64url');
  const unsigned =
    part({ alg: 'RS256', typ: 'JWT' }) +
    '.' +
    part({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    });
  let assertion: string;
  try {
    assertion =
      unsigned +
      '.' +
      createSign('RSA-SHA256')
        .update(unsigned)
        .sign(sa.private_key.replace(/\\n/g, '\n'), 'base64url');
  } catch {
    throw new ProviderFailure('key_rejected');
  }
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal,
  });
  const body = z
    .object({ access_token: z.string().min(10), expires_in: z.number() })
    .safeParse(await res.json().catch(() => null));
  if (!res.ok || !body.success) {
    retryAt.set('vertex', Date.now() + 300000);
    throw new ProviderFailure('key_rejected');
  }
  vertexToken = {
    value: body.data.access_token,
    until: Date.now() + body.data.expires_in * 1000,
    who: sa.client_email,
  };
  return vertexToken.value;
}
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
  const key =
    p === 'vertex'
      ? (vertexAccount() || vertexFederation() || vertexNative()) &&
        vertexLocation()
        ? 'service-account'
        : undefined
      : env[name]?.trim();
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
    ((p === 'gemini' || p === 'vertex') && model.includes('/'))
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
  ].filter(
    (p) => p !== 'vertex' && (retryAt.get(p) ?? 0) <= now && externalConfig(p),
  );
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
  // Prepaid Google Cloud credit goes first while it lasts. When it runs out
  // or is turned off, Vertex fails, waits five minutes and the rest carry on.
  if ((retryAt.get('vertex') ?? 0) <= now && externalConfig('vertex'))
    ordered.unshift('vertex');
  return ordered;
}

export class ProviderFailure extends Error {
  constructor(
    readonly reason: string,
    readonly status?: number,
    readonly tokens = 0,
  ) {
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
function checkKeyFormat(key: string) {
  // The API key list only shows a mask. Avoid forwarding a pasted
  // placeholder, a truncated tracking ID or a quoted string.
  if (/[•*…'"]|\.\.\./.test(key)) throw new ProviderFailure('key_format');
}

// Cron only. Model discovery uses no shop data and generates no tokens.
// Never put it in the counter or bill-reading request path.
export async function checkDeepseekModel(signal: AbortSignal) {
  const cfg = externalConfig('deepseek');
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  if (!cfg || !key) throw new ProviderFailure('unavailable');
  checkKeyFormat(key);
  const response = await fetch('https://api.deepseek.com/models', {
    headers: { authorization: 'Bearer ' + key },
    redirect: 'error',
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    const reason = (
      {
        401: 'key_rejected',
        402: 'credit_exhausted',
        403: 'access_denied',
        429: 'busy',
      } as Record<number, string>
    )[response.status];
    throw new ProviderFailure(
      reason ?? 'discovery_unavailable',
      response.status,
    );
  }
  const list = z
    .object({
      data: z.array(
        z.object({
          id: z.string(),
          input_modalities: z.array(z.string()).optional(),
        }),
      ),
    })
    .safeParse(await response.json().catch(() => null));
  if (!list.success) throw new ProviderFailure('discovery_unavailable');
  const model = list.data.data.find((item) => item.id === cfg.model);
  if (!model) throw new ProviderFailure('model_not_found');
  if (model.input_modalities && !model.input_modalities.includes('image'))
    throw new ProviderFailure('image_unsupported');
}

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
  const [name, , , base] = platforms[p];
  const vertex = p === 'vertex';
  const key = vertex
    ? await vertexAccess(input.signal)
    : process.env[name]?.trim();
  if (!key) throw new ProviderFailure('unavailable');
  if (p === 'deepseek') checkKeyFormat(key);
  const loc = vertexLocation() ?? 'global';
  const endpoint = vertex
    ? (loc === 'global'
        ? base
        : base.replace('https://', 'https://' + loc + '-')) +
      'projects/' +
      vertexProject() +
      '/locations/' +
      loc +
      '/publishers/google/models/'
    : base;
  const gem = p === 'gemini' || vertex,
    images = input.images ?? [],
    json = images.length > 0;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (p === 'gemini') headers['x-goog-api-key'] = key;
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
          // Gemini 3 thinks at MEDIUM by default, and thinking counts towards
          // maxOutputTokens. Reading a bill needs little reasoning: LOW is
          // faster and cheaper; a short check needs almost none.
          ...(/^gemini-3/.test(cfg.model)
            ? {
                thinkingConfig: {
                  thinkingLevel: input.maxTokens < 500 ? 'MINIMAL' : 'LOW',
                },
              }
            : {}),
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
      403: 'access_denied',
      402: 'credit_exhausted',
      404: 'model_not_found',
      408: 'timed_out',
      422: 'request_refused',
      429: 'busy',
    };
    throw new ProviderFailure(
      reasons[res.status] ?? 'provider_down',
      res.status,
    );
  }
  retryAt.delete(p);
  const parsed = resultSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new ProviderFailure('unreadable_reply');
  const answer = parsed.data,
    tokens =
      answer.usageMetadata?.totalTokenCount ?? answer.usage?.total_tokens ?? 0,
    choice = answer.choices?.[0],
    candidate = answer.candidates?.[0];
  if (
    choice?.message?.refusal ||
    choice?.finish_reason === 'content_filter' ||
    answer.promptFeedback?.blockReason ||
    (candidate?.finishReason &&
      !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason))
  )
    throw new ProviderFailure('blocked', res.status, tokens);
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
    throw new ProviderFailure('unreadable_reply', res.status, tokens);
  return {
    text,
    tokens,
  };
}
