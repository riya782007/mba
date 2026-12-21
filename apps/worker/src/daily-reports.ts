import { setTimeout as delay } from 'node:timers/promises';

import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  DeleteMessageCommand,
  type Message,
  ReceiveMessageCommand,
  type SQSClient,
} from '@aws-sdk/client-sqs';
import type { createDatabase } from '@mba/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { deferDelivery } from './retry';

const schema = z.strictObject({
  type: z.literal('erp.daily.v1'),
  orgId: z.uuid(),
  userId: z.uuid(),
  scheduledAt: z.iso.datetime(),
});
type Database = ReturnType<typeof createDatabase>;

export function businessDate(instant: string) {
  // India has a fixed UTC+05:30 offset. Replays keep the scheduled business day.
  return new Date(Date.parse(instant) + (330 - 1440) * 60000)
    .toISOString()
    .slice(0, 10);
}

export async function dailyReport(db: Database, job: z.infer<typeof schema>) {
  const { orgId, userId } = job;
  const date = businessDate(job.scheduledAt);
  return db.withTenant({ orgId, userId }, async (tx) => {
    const auth = await tx.execute(sql`select 1 from org_member m
      join organization o on o.id=m.org_id
      join app_user u on u.id=m.user_id
      where m.org_id=${orgId} and m.user_id=${userId} and m.role in ('owner','admin')
      and o.deleted_at is null and o.suspended_at is null and u.deleted_at is null
      and exists(select 1 from shop_entitlement e where e.org_id=m.org_id and e.feature='erp'
        and e.starts_at<=now() and e.ends_at>now() and e.revoked_at is null)`);
    if (!auth.rowCount) return null;
    // Signed postings already include refunds. Keep exact decimal text for sums.
    const result = await tx.execute(sql`select u.code as entity,s.code as site,
      coalesce(d.status,'no_session') as day_status,count(b.id)::text as bills,
      coalesce(sum(b.taxable),0)::text as taxable_paise,
      coalesce(sum(b.cgst),0)::text as cgst_paise,coalesce(sum(b.sgst),0)::text as sgst_paise,
      coalesce(sum(b.igst),0)::text as igst_paise,coalesce(sum(b.round_off),0)::text as rounding_paise,
      coalesce(sum(b.payable),0)::text as payable_paise,
      count(b.id) filter(where cardinality(b.sync_flags)>0)::text as flagged_bills
      from erp_site s join erp_org_unit u on (u.org_id,u.id)=(s.org_id,s.ou_id)
      left join erp_pos_day d on (d.org_id,d.site_id)=(s.org_id,s.id) and d.business_date=${date}::date
      left join erp_bill b on (b.org_id,b.site_id)=(s.org_id,s.id) and b.bill_date=${date}::date
      where s.org_id=${orgId} and (d.id is not null or b.id is not null)
      group by u.code,s.code,d.status order by u.code,s.code`);
    return { date, currency: 'INR', stores: result.rows };
  });
}

export async function exportDelivery(
  db: Database,
  sqs: { send: (command: DeleteMessageCommand) => Promise<unknown> },
  s3: {
    send: (
      command: PutObjectCommand,
      options: { abortSignal: AbortSignal },
    ) => Promise<unknown>;
  },
  queue: string,
  bucket: string,
  message: Message,
) {
  if (!message.Body || !message.ReceiptHandle)
    throw Error('Incomplete delivery');
  const job = schema.parse(JSON.parse(message.Body));
  const report = await dailyReport(db, job);
  if (report) {
    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key:
            'erp/daily/' +
            job.orgId.toLowerCase() +
            '/' +
            report.date +
            '.json',
          ContentType: 'application/json',
          Body: JSON.stringify(report),
          IfNoneMatch: '*',
        }),
        { abortSignal: AbortSignal.timeout(30000) },
      );
    } catch (error) {
      // S3 rejected the conditional write because another delivery already committed.
      if (!(error instanceof Error && error.name === 'PreconditionFailed'))
        throw error;
    }
  }
  // Revoked entitlements intentionally acknowledge without generating an export.
  await sqs.send(
    new DeleteMessageCommand({
      QueueUrl: queue,
      ReceiptHandle: message.ReceiptHandle,
    }),
  );
  return report ? 'delivered' : 'skipped';
}

export async function pollReports(
  db: Database,
  sqs: SQSClient,
  region: string,
  stop: AbortSignal,
  warn: () => void,
) {
  const queue = process.env.ERP_REPORT_QUEUE_URL,
    bucket = process.env.ERP_EXPORT_BUCKET;
  if (!queue && !bucket) return;
  if (!queue || !bucket) {
    warn();
    return;
  }
  const s3 = new S3Client({ region, ignoreConfiguredEndpointUrls: true });
  try {
    while (!stop.aborted) {
      try {
        const { Messages } = await sqs.send(
          new ReceiveMessageCommand({
            QueueUrl: queue,
            WaitTimeSeconds: 20,
            MaxNumberOfMessages: 1,
            MessageSystemAttributeNames: ['ApproximateReceiveCount'],
          }),
          { abortSignal: stop },
        );
        for (const msg of Messages ?? []) {
          try {
            await exportDelivery(db, sqs, s3, queue, bucket, msg);
          } catch {
            warn();
            await deferDelivery(sqs, queue, msg);
          }
        }
      } catch {
        if (!stop.aborted) {
          warn();
          await delay(2000, undefined, { signal: stop }).catch(() => undefined);
        }
      }
    }
  } finally {
    s3.destroy();
  }
}
