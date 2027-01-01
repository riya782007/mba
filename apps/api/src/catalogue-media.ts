import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createVercelAwsCredentials } from '@mba/ai';
import type { CatalogueCommand } from '@mba/contracts';
import { blankProduct } from '@mba/labels';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';

import { fail } from './billing-book';
import { type CatalogueSession, conflict } from './catalogue';
const credentials = createVercelAwsCredentials();
const client = new S3Client({
  region: process.env.AWS_REGION || 'ap-south-1',
  ...(credentials ? { credentials } : {}),
});
function object(key: string) {
  return {
    Bucket:
      process.env.LABEL_PRIVATE_BUCKET ??
      process.env.MBA_FILES_BUCKET ??
      fail('STORAGE_UNAVAILABLE', 503),
    Key: key,
  };
}
// https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html
// https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html
export const catalogueStorage = {
  sign: (key: string) =>
    getSignedUrl(client, new GetObjectCommand(object(key)), { expiresIn: 120 }),
};
/** A catalogue photo's large copy, for the AI product writer. */
export async function readCataloguePhoto(org: string, key: string) {
  if (!key.startsWith('org/' + org.toLowerCase() + '/catalogue/'))
    return fail('FORBIDDEN', 403);
  const found = await client
    .send(new GetObjectCommand(object(key + '.webp')))
    .catch(() => fail('STORAGE_UNAVAILABLE', 503));
  if (!found.Body) return fail('STORAGE_UNAVAILABLE', 503);
  return Buffer.from(await found.Body.transformToByteArray());
}
export function thumbnail(org: string, key: string, large = false) {
  if (!key.startsWith('org/' + org.toLowerCase() + '/catalogue/'))
    return fail('FORBIDDEN', 403);
  return catalogueStorage.sign(key + (large ? '.webp' : '.thumb.webp'));
}
export async function media(
  s: CatalogueSession,
  x: Extract<CatalogueCommand, { action: 'image' | 'photo' | 'print' }>,
) {
  const p =
    (
      await s.rows<{
        id: string;
        version: number;
        photo: string;
        item: string;
        code: string;
        rate: number;
        style: string;
        color: string;
        pack: number;
      }>(
        sql`select v.id,v.version,v.photo,p.name item,p.article style,v.sku code,v.colour color,v.pack,coalesce((v.pricing->>'rate')::int,v.rate_paise::int) rate from variant v join product p on v.product_id=p.id where v.id=${x.variant}`,
      )
    )[0] ?? conflict();
  if (x.action === 'image')
    return { image: p.photo ? await thumbnail(s.org, p.photo, true) : null };
  if (x.action === 'print') {
    s.need('print');
    if (x.pack !== 1 && x.pack !== p.pack) return fail('INVALID_PACK');
    const queued = !!(
      await s.rows(
        sql`select 1 from shop_entitlement where feature='ai_labels' and revoked_at is null and starts_at<=now() and ends_at>now()`,
      )
    ).length;
    const { id, item, code, rate, color, style, pack } = p;
    const job = {
      p: { ...blankProduct(), id, item, code, rate, color, style, pack },
      qtyOnLabel: x.pack,
      copies: x.copies,
    };
    return s.record(
      { job },
      queued ? { queued, id: s.op, counter: x.counter } : { queued, job },
    );
  }
  s.need('edit');
  if (x.version !== p.version) return conflict();
  const key = 'org/' + s.org.toLowerCase() + '/catalogue/' + s.op;
  const image = sharp(Buffer.from(x.data, 'base64'), {
    limitInputPixels: 16000000,
    failOn: 'warning',
  });
  const meta = await image.metadata().catch(() => fail('INVALID_IMAGE'));
  if (!['jpeg', 'png', 'webp'].includes(meta.format) || (meta.pages ?? 1) > 1)
    return fail('INVALID_IMAGE');
  for (const size of [1400, 240]) {
    const Body = await image
      .clone()
      .rotate()
      .resize(size, size, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer()
      .catch(() => fail('INVALID_IMAGE'));
    await client.send(
      new PutObjectCommand({
        ...object(key + (size === 240 ? '.thumb.webp' : '.webp')),
        Body,
        ContentType: 'image/webp',
        ServerSideEncryption:
          process.env.LABEL_S3_KMS === 'true' ? 'aws:kms' : 'AES256',
      }),
    );
  }
  return s.record({ key });
}
