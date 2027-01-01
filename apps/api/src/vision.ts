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
  colourCount,
  colourCountPrompt,
  createVercelAwsCredentials,
  invokeBedrockVision,
  LABEL_LOOK_PROMPT,
  labelLook,
  loadAiConfig,
  probe,
  productCopy,
  productCopyPrompt,
  readBill,
  safeProductDraft,
  type Vision,
} from '@mba/ai';
import type { LabelCommand } from '@mba/labels';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import { v7 } from 'uuid';

import { finishAttempt, reserveAttempt } from './ai-meter';
import { readCataloguePhoto } from './catalogue-media';
export { paidAllowance } from './ai-meter';
import { AccountProblem } from './errors';
import type { Shop } from './purchases';
import { audit } from './shop';
import {
  candidates,
  externalConfig,
  invokeShopAi,
  ProviderFailure,
} from './shop-ai';

type Run = <T>(work: (s: Shop) => Promise<T>) => Promise<T>;
// https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html
const credentials = createVercelAwsCredentials();
const client = new S3Client({
  region: process.env.AWS_REGION || 'ap-south-1',
  ...(credentials ? { credentials } : {}),
});
const fail = (code: string, status = 503): never => {
  throw new AccountProblem(status, code);
};
function boundedMs(raw: string | undefined, fallback: number) {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 5000 && n <= 280000 ? n : fallback;
}

// An existing consent record mentions AWS alone. Never expand that scope
// merely because a key was added to the deployment.
export function configuration(
  p: Vision,
  approved: readonly Vision[] = ['bedrock'],
) {
  if (!approved.includes(p)) return;
  if (p !== 'bedrock') return externalConfig(p);
  if (process.env.AI_PROVIDER !== 'bedrock') return;
  const price = Number(process.env.LABEL_BEDROCK_PAISE_PER_MILLION ?? 12000);
  if (!Number.isSafeInteger(price) || price < 1 || price > 1000000000) return;
  try {
    const config = loadAiConfig();
    return { model: config.textModelId, price };
  } catch {
    return;
  }
}
export function resolveVisionOrder(
  approved: readonly Vision[] = ['bedrock'],
): Vision[] {
  return [...new Set(approved)].filter((p) => configuration(p, approved));
}

export function availableReaders(dense = false) {
  return resolveVisionOrder([
    ...candidates(dense ? 'dense' : 'bill'),
    'bedrock',
  ]);
}

function shopReaders(s: Shop, dense = false) {
  return s.config.externalProcessing
    ? availableReaders(dense)
    : resolveVisionOrder();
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
export function failureReason(error: unknown) {
  if (error instanceof ProviderFailure) return error.reason;
  if (!(error instanceof AiError)) return 'network_error';
  switch (error.code) {
    case 'AI_TIMEOUT':
      return 'timed_out';
    case 'AI_THROTTLED':
      return 'busy';
    case 'AI_INVALID_RESPONSE':
      return 'unreadable_reply';
    default:
      return error.retryable ? 'provider_down' : 'unavailable';
  }
}
function consent(s: Shop) {
  if (s.level !== 'full' || !s.config.consent)
    return fail('AI_CONSENT_REQUIRED', 403);
}
async function reserve(s: Shop, p: Vision, model: string) {
  consent(s);
  if (p !== 'bedrock' && !s.config.externalProcessing)
    return fail('AI_CONSENT_REQUIRED', 403);
  return reserveAttempt(s, p, model, 'ai_labels', s.config.paidLimit);
}

async function vision(
  run: Run,
  image: Buffer,
  expected: number,
  test: boolean,
  enabled: Vision[],
) {
  const deadline = Math.min(
      75000,
      boundedMs(process.env.AI_DEADLINE_MS, 75000),
    ),
    signal = AbortSignal.timeout(deadline),
    // One slow provider must not use up the whole reading time.
    perProvider = boundedMs(process.env.AI_PROVIDER_TIMEOUT_MS, 25000);
  const reasons: Partial<Record<Vision, string>> = {};

  const { width, height } = await sharp(image).metadata();
  if (!test && (expected >= 10 || height > width * 1.35)) {
    enabled = availableReaders(true).filter((p) => enabled.includes(p));
  }
  // Bound disclosure and expense even if every configured key fails.
  enabled = enabled.slice(0, test ? 1 : 3);
  if (!enabled.length) return fail('AI_UNAVAILABLE');
  let accepted: Vision | undefined;
  let stop = false;
  let attempts = 0;
  const sendOnce = async (a: Attempt) => {
    // Route to a backup only if the first pass failed. Never distribute
    // the draft or detail strips to more services after one reader worked.
    if (stop || (accepted && a.provider !== accepted) || attempts >= 7)
      return null;
    const cfg = configuration(a.provider, enabled);
    if (!cfg) return null;
    // A reader that timed out or refused on this bill is not asked again for it.
    const before = reasons[a.provider];
    if (before) return null;
    if (signal.aborted) return fail('AI_TIMEOUT', 504);
    const id = await run((s) => reserve(s, a.provider, cfg.model));
    attempts++;
    const start = Date.now();
    let tokens = 0,
      body: unknown = null,
      ok = false;
    const attemptSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(perProvider),
    ]);
    try {
      const result =
        a.provider === 'bedrock'
          ? await invokeBedrockVision({
              imageBase64: a.image,
              contextImageBase64: a.contextImage,
              prompt: a.prompt,
              signal: attemptSignal,
            })
          : await invokeShopAi(a.provider, {
              prompt: a.prompt,
              images: a.contextImage ? [a.contextImage, a.image] : [a.image],
              signal: attemptSignal,
              maxTokens: test ? 1000 : 8192,
            });
      tokens = result.tokens;
      body = parseAiJson(result.text);
      ok = billDraft.safeParse(body).success;
      if (ok) accepted = a.provider;
      reasons[a.provider] = ok ? undefined : 'unreadable_reply';
    } catch (error) {
      if (error instanceof ProviderFailure) tokens = error.tokens;
      reasons[a.provider] = attemptSignal.aborted
        ? 'timed_out'
        : failureReason(error);
      if (reasons[a.provider] === 'blocked') stop = true;
    }
    await run(({ tx }) =>
      finishAttempt(
        tx,
        id,
        ok ? 'ok' : 'failed:' + (reasons[a.provider] ?? 'unknown'),
        tokens,
        start,
        cfg.price,
      ),
    );
    if (signal.aborted) return fail('AI_TIMEOUT', 504);
    return ok ? body : null;
  };
  const send = async (a: Attempt) => {
    const prior = attempts;
    const reply = await sendOnce(a);
    if (
      !test &&
      !reply &&
      attempts > prior &&
      reasons[a.provider] === 'unreadable_reply' &&
      !signal.aborted &&
      attempts < 7
    ) {
      reasons[a.provider] = undefined;
      return sendOnce({
        ...a,
        prompt:
          a.prompt +
          '\nInvalid bill JSON. Return the specified object with nonempty lines, integer paise and null for unreadable values.',
      });
    }
    return reply;
  };
  const data = image.toString('base64');
  if (test) {
    const result = await probe(enabled, send, data);
    const first = enabled[0];
    if (!first) return fail('AI_UNAVAILABLE');
    return result[first]
      ? { ok: true }
      : { ok: false, reason: reasons[first] ?? 'wrong_answer' };
  }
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
    const draft = await readBill(
      { image: data, strips, expected },
      enabled,
      send,
    );
    return draft;
  } catch (err) {
    if (err instanceof AccountProblem) throw err;
    // Preserve a safe, actionable reason when the primary pass failed.
    if (
      err instanceof Error &&
      err.message === 'AI_' + enabled.join('_').toUpperCase()
    ) {
      const failures = Object.values(reasons);
      if (failures.includes('unreadable_reply'))
        return fail('AI_READER_UNREADABLE', 422);
      switch (failures.at(-1)) {
        case 'timed_out':
          return fail('AI_TIMEOUT', 504);
        case 'out_of_credit_or_busy':
        case 'busy':
          return fail('AI_READER_BUSY', 429);
        case 'unreadable_reply':
          return fail('AI_READER_UNREADABLE', 422);
        default:
          return fail('AI_READER_OFFLINE');
      }
    }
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
      let readers: Vision[] = [];
      if (x.action === 'read' || x.action === 'probe') {
        consent(s);
        readers = shopReaders(s);
        if (!readers.length) return fail('AI_UNAVAILABLE');
      }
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
      return { storage: { Bucket: bucket, Key: object }, readers };
    });
    if (x.action === 'keep') return { ok: true };
    if (inline)
      return vision(
        run,
        await cleanPhoto(inline).catch(() => fail('INVALID_PHOTO', 422)),
        x.action === 'read' ? x.expected : 0,
        false,
        ref.readers,
      );
    if (x.action === 'probe') {
      const sample = await sharp(
        Buffer.from(
          '<svg width="420" height="120" xmlns="http://www.w3.org/2000/svg"><rect width="420" height="120" fill="white"/><text x="10" y="65" font-size="22">1 Ring   2 pcs   Rs 100   Rs 200</text></svg>',
        ),
      )
        .jpeg()
        .toBuffer();
      return vision(run, sample, 1, true, ref.readers);
    }
    if (x.action === 'upload') {
      const data = await cleanPhoto(x.data).catch(() =>
        fail('INVALID_PHOTO', 422),
      );
      await client
        .send(
          new PutObjectCommand({
            ...ref.storage,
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
    const command = new GetObjectCommand(ref.storage);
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
      ref.readers,
    );
  }
  return undefined;
}

/**
 * "Copy my label": what is printed on the shop's own label, and how. One
 * reader at a time, the next only if the first fails; same consent,
 * allowance and metering as reading a bill.
 */
export async function lookLabel(
  x: Extract<LabelCommand, { action: 'look' }>,
  run: Run,
) {
  const readers = await run(async (s) => {
    consent(s);
    const r = shopReaders(s);
    if (!r.length) return fail('AI_UNAVAILABLE');
    return r.slice(0, 2);
  });
  const image = await cleanPhoto(x.data).catch(() =>
    fail('INVALID_PHOTO', 422),
  );
  const data = image.toString('base64');
  const timeout = boundedMs(process.env.AI_PROVIDER_TIMEOUT_MS, 25000);
  const deadline = AbortSignal.timeout(Math.min(75000, timeout * 2));
  for (const provider of readers) {
    const cfg = configuration(provider, readers);
    if (!cfg || deadline.aborted) continue;
    for (let retry = 0; retry < 2 && !deadline.aborted; retry++) {
      const signal = AbortSignal.any([deadline, AbortSignal.timeout(timeout)]);
      const prompt =
        LABEL_LOOK_PROMPT +
        (retry
          ? '\nInvalid JSON or blank tag. Return the specified object with readable fields or an identifiable code. Never guess.'
          : '');
      const id = await run((s) => reserve(s, provider, cfg.model));
      const start = Date.now();
      let tokens = 0,
        why = 'unknown',
        look: ReturnType<typeof labelLook.parse> | null = null;
      try {
        const result =
          provider === 'bedrock'
            ? await invokeBedrockVision({
                imageBase64: data,
                prompt,
                signal,
              })
            : await invokeShopAi(provider, {
                prompt,
                images: [data],
                signal,
                maxTokens: 2000,
              });
        tokens = result.tokens;
        const parsed = labelLook.safeParse(parseAiJson(result.text));
        look = parsed.success ? parsed.data : null;
        if (!look) why = 'unreadable_reply';
      } catch (error) {
        if (error instanceof ProviderFailure) tokens = error.tokens;
        look = null;
        why = signal.aborted ? 'timed_out' : failureReason(error);
      }
      await run(({ tx }) =>
        finishAttempt(
          tx,
          id,
          look ? 'ok' : 'failed:' + why,
          tokens,
          start,
          cfg.price,
        ),
      );
      if (look) return { look, codes: x.codes };
      if (why === 'blocked') return fail('AI_READER_UNREADABLE', 422);
      if (why !== 'unreadable_reply') break;
    }
  }
  return fail('AI_READER_UNREADABLE', 422);
}

/**
 * AI product page: a draft title, description and search words for one
 * catalogue item, from its photo and the details the shop typed. Same consent,
 * allowance and metering as reading a bill; the trader edits before saving.
 */
export async function writeProduct(
  x: Extract<LabelCommand, { action: 'write' }>,
  run: Run,
) {
  const found = await run(async (s) => {
    consent(s);
    const readers = shopReaders(s);
    if (!readers.length) return fail('AI_UNAVAILABLE');
    const item = (
      await s.tx.execute<{
        name: string;
        article: string | null;
        colour: string | null;
        size: string | null;
        polish: string | null;
        details: Record<string, string> | null;
        photo: string | null;
      }>(
        sql`select p.name,p.article,v.colour,v.size,v.polish,p.details,v.photo from variant v join product p on p.id=v.product_id where v.id=${x.variant}`,
      )
    ).rows[0];
    if (!item) return fail('NOT_FOUND', 404);
    if (!item.photo) return fail('PHOTO_REQUIRED', 422);
    return { readers: readers.slice(0, 2), item, org: s.org };
  });
  const image = await sharp(
    await readCataloguePhoto(found.org, found.item.photo ?? ''),
  )
    .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer()
    .catch(() => fail('INVALID_PHOTO', 422));
  const d = found.item.details ?? {};
  const prompt = productCopyPrompt(
    {
      name: found.item.name,
      article: found.item.article ?? '',
      colour: found.item.colour ?? '',
      size: found.item.size ?? '',
      polish: found.item.polish ?? '',
      category: d.category ?? '',
      subcategory: d.subcategory ?? '',
      style: d.style ?? '',
    },
    x.lang,
  );
  const data = image.toString('base64');
  const timeout = boundedMs(process.env.AI_PROVIDER_TIMEOUT_MS, 25000);
  const deadline = AbortSignal.timeout(Math.min(60000, timeout * 2));
  for (const provider of found.readers) {
    const cfg = configuration(provider, found.readers);
    if (!cfg || deadline.aborted) continue;
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(timeout)]);
    const id = await run((s) => reserve(s, provider, cfg.model));
    const start = Date.now();
    let tokens = 0,
      why = 'unknown',
      copy: ReturnType<typeof productCopy.parse> | null = null;
    try {
      const result =
        provider === 'bedrock'
          ? await invokeBedrockVision({ imageBase64: data, prompt, signal })
          : await invokeShopAi(provider, {
              prompt,
              images: [data],
              signal,
              maxTokens: 800,
            });
      tokens = result.tokens;
      const parsed = productCopy.safeParse(parseAiJson(result.text));
      if (parsed.success && !safeProductDraft(parsed.data, x.lang)) {
        // Do not spend another attempt on an unsupported claim.
        why = 'blocked';
      } else {
        copy = parsed.success ? parsed.data : null;
        if (!copy) why = 'unreadable_reply';
      }
    } catch (error) {
      if (error instanceof ProviderFailure) tokens = error.tokens;
      why = signal.aborted ? 'timed_out' : failureReason(error);
    }
    await run(({ tx }) =>
      finishAttempt(
        tx,
        id,
        copy ? 'ok' : 'failed:' + why,
        tokens,
        start,
        cfg.price,
      ),
    );
    if (copy) return { copy };
    if (why === 'blocked') break;
  }
  return fail('AI_READER_UNREADABLE', 422);
}

/**
 * Colour split from a photo: a suggested count per colour of one design.
 * Same consent, allowance and metering as reading a bill; nothing is saved.
 */
export async function countColours(
  x: Extract<LabelCommand, { action: 'colours' }>,
  run: Run,
) {
  const readers = await run(async (s) => {
    consent(s);
    const r = shopReaders(s);
    if (!r.length) return fail('AI_UNAVAILABLE');
    return r.slice(0, 2);
  });
  const image = await sharp(Buffer.from(x.data, 'base64'))
    .rotate()
    .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer()
    .catch(() => fail('INVALID_PHOTO', 422));
  const data = image.toString('base64');
  const prompt = colourCountPrompt(x.expected);
  const timeout = boundedMs(process.env.AI_PROVIDER_TIMEOUT_MS, 25000);
  const deadline = AbortSignal.timeout(Math.min(60000, timeout * 2));
  for (const provider of readers) {
    const cfg = configuration(provider, readers);
    if (!cfg || deadline.aborted) continue;
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(timeout)]);
    const id = await run((s) => reserve(s, provider, cfg.model));
    const start = Date.now();
    let tokens = 0,
      why = 'unknown',
      counted: ReturnType<typeof colourCount.parse> | null = null;
    try {
      const result =
        provider === 'bedrock'
          ? await invokeBedrockVision({ imageBase64: data, prompt, signal })
          : await invokeShopAi(provider, {
              prompt,
              images: [data],
              signal,
              maxTokens: 500,
            });
      tokens = result.tokens;
      const parsed = colourCount.safeParse(parseAiJson(result.text));
      counted = parsed.success ? parsed.data : null;
      if (!counted) why = 'unreadable_reply';
    } catch (error) {
      if (error instanceof ProviderFailure) tokens = error.tokens;
      why = signal.aborted ? 'timed_out' : failureReason(error);
    }
    await run(({ tx }) =>
      finishAttempt(
        tx,
        id,
        counted ? 'ok' : 'failed:' + why,
        tokens,
        start,
        cfg.price,
      ),
    );
    if (counted) {
      const total = counted.colours.reduce((a, c) => a + c.count, 0);
      return {
        ...counted,
        total,
        unsure: counted.unsure || (!!x.expected && total !== x.expected),
      };
    }
    if (why === 'blocked') break;
  }
  return fail('AI_READER_UNREADABLE', 422);
}
