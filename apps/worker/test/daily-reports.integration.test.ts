import { randomUUID } from 'node:crypto';

import type { PutObjectCommand } from '@aws-sdk/client-s3';
import type { DeleteMessageCommand } from '@aws-sdk/client-sqs';
import { createDatabase, migrateDatabase } from '@mba/db';
import { startPostgres } from '@mba/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { businessDate, exportDelivery } from '../src/daily-reports';

const sqs = { send: vi.fn<(command: DeleteMessageCommand) => Promise<void>>() };
const s3 = { send: vi.fn<(command: PutObjectCommand) => Promise<void>>() };
let pg: Awaited<ReturnType<typeof startPostgres>>;
let db: ReturnType<typeof createDatabase>;
const job = { type: 'erp.daily.v1', scheduledAt: '2026-12-22T00:45:00Z' };
const send = (who: { orgId: string; userId: string }) =>
  exportDelivery(db, sqs, s3, 'test-queue', 'test-bucket', {
    ReceiptHandle: 'r',
    Body: JSON.stringify({ ...job, ...who }),
  });
beforeAll(async () => {
  pg = await startPostgres();
  await migrateDatabase(pg.migratorUrl);
  db = createDatabase(pg.appUrl);
}, 180000);
beforeEach(() => {
  sqs.send.mockReset().mockResolvedValue(undefined);
  s3.send.mockReset().mockResolvedValue(undefined);
});
afterAll(async () => {
  await db?.close();
  await pg?.stop();
});

it('uses scheduled India midnight, even on redelivery across years', () => {
  expect(businessDate('2026-12-31T18:29:59Z')).toBe('2026-12-30');
  expect(businessDate('2026-12-31T18:30:00Z')).toBe('2026-12-31');
});

async function shop() {
  const tenant = await pg.seedOrganization();
  const { orgId } = tenant;
  await db.withTenant(tenant, async (tx) => {
    await tx.execute(sql`insert into shop_entitlement(id,org_id,feature,source,ends_at)
   values(gen_random_uuid(),${orgId},'erp','grant',now()+interval '1 day')`);
  });
  return tenant;
}

it('aggregates signed postings by shop and date without personal data; acknowledges a lost response only after conditional retry', async () => {
  const tenant = await shop(),
    other = await shop();
  const { orgId } = tenant,
    unit = randomUUID(),
    site = randomUUID();
  await db.withTenant(tenant, async (tx) => {
    await tx.execute(
      sql`insert into erp_org_unit(id,org_id,code,legal_name,state_code) values(${unit},${orgId},'MH','Demo Retail','27')`,
    );
    await tx.execute(
      sql`insert into erp_site(id,org_id,ou_id,code,name,kind,state_code) values(${site},${orgId},${unit},'S1','Store One','store_coco','27')`,
    );
    for (const [i, value] of [10500, -4200, 9000].entries()) {
      await tx.execute(sql`insert into erp_bill(id,org_id,ou_id,site_id,doc_no,bill_date,client_ref,customer_name,gross,promo_discount,manual_discount,net,taxable,cgst,sgst,igst,round_off,payable,cost)
    values(gen_random_uuid(),${orgId},${unit},${site},${'D' + i},${i === 2 ? '2026-12-22' : '2026-12-21'},${randomUUID()},'Private Test',${value},0,0,${value},${value},0,0,0,0,${value},0)`);
    }
  });

  await send(other);
  expect(
    JSON.parse(String(s3.send.mock.calls[0]?.[0].input.Body)).stores,
  ).toEqual([]);
  sqs.send.mockRejectedValueOnce(new Error('Lost response'));
  await expect(send(tenant)).rejects.toThrow('Lost response');
  const written = s3.send.mock.calls[1]?.[0].input;
  expect(written).toMatchObject({
    IfNoneMatch: '*',
    Key: 'erp/daily/' + orgId + '/2026-12-21.json',
  });
  expect(JSON.parse(String(written?.Body)).stores).toMatchObject([
    {
      entity: 'MH',
      site: 'S1',
      bills: '2',
      payable_paise: '6300',
      day_status: 'no_session',
    },
  ]);
  expect(written?.Body).not.toContain('Private Test');
  s3.send.mockRejectedValueOnce(
    Object.assign(new Error('exists'), { name: 'PreconditionFailed' }),
  );
  await expect(send(tenant)).resolves.toBe('delivered');
  expect(s3.send.mock.calls[2]?.[0].input.Key).toBe(written?.Key);
});

it('skips missing access, foreign users and revoked grants; storage failures stay queued', async () => {
  const tenant = await shop(),
    other = await pg.seedOrganization();
  expect(await send(other)).toBe('skipped');
  expect(await send({ ...tenant, userId: other.userId })).toBe('skipped');
  expect(s3.send.mock.calls).toHaveLength(0);
  s3.send.mockRejectedValueOnce(new Error('unavailable'));
  await expect(send(tenant)).rejects.toThrow('unavailable');
  expect(sqs.send.mock.calls).toHaveLength(2);
  await db.withTenant(tenant, async (tx) => {
    await tx.execute(
      sql`update shop_entitlement set revoked_at=now() where org_id=${tenant.orgId}`,
    );
  });
  expect(await send(tenant)).toBe('skipped');
  expect(s3.send.mock.calls).toHaveLength(1);
});
