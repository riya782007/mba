// Loaded only by Playwright's loopback identity fixture. Use the real purchase
// controller, plan, RLS and Postgres function. Keep storage and inference offline.
const { startPostgres } = require('@mba/testing');
const { createDatabase, migrateDatabase } = require('@mba/db');
const { labelCommand } = require('@mba/labels');
const { billingCommand, catalogueCommand } = require('@mba/contracts');
const { Billing } = require('../dist/billing');
const { Catalogue } = require('../dist/catalogue');
const { Purchases } = require('../dist/purchases');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { randomUUID } = require('node:crypto');
const objects = new Map();
require('../dist/catalogue-media').catalogueStorage.sign = async (key) =>
  'data:image/webp;base64,' + objects.get(key).toString('base64');
const actors = new Map();
let ready;
async function start() {
  const postgres = await startPostgres();
  await migrateDatabase(postgres.migratorUrl);
  const db = createDatabase(postgres.appUrl);
  process.env.NEWVORA_ORG_ID = (await postgres.seedOrganization()).orgId;
  Object.assign(process.env, {
    // A fresh throwaway key per test run, so cost-code words can be sealed.
    LABEL_CODE_MASTER_KEY:
      process.env.LABEL_CODE_MASTER_KEY ||
      require('node:crypto').randomBytes(32).toString('base64'),
    STOREFRONT_BASE_DOMAIN: 'localhost',
    STOREFRONT_SERVICE_SECRET: 'loopback-only-storefront-test-service',
    WEBSITE_ENCRYPTION_KEY: require('node:crypto')
      .randomBytes(32)
      .toString('base64'),
    AI_PROVIDER: 'bedrock',
    AWS_REGION: 'ap-south-1',
    AI_ALLOW_CROSS_REGION: 'false',
    LABEL_PRIVATE_BUCKET: 'offline',
  });
  S3Client.prototype.send = async function (cmd) {
    const { Key, Body } = cmd.input;
    if (cmd instanceof PutObjectCommand) {
      objects.set(Key, Body);
      return {};
    }
    return { Body: { transformToByteArray: () => objects.get(Key) } };
  };
  require('@aws-sdk/client-bedrock-runtime').BedrockRuntimeClient.prototype.send =
    async function (cmd) {
      if (JSON.stringify(cmd?.input ?? {}).includes("shop's own price label")) {
        const look = {
          shape: 'rect',
          aspect: 2,
          code: 'qr',
          codeSide: 'left',
          fields: [
            { role: 'shop', text: 'Silver Studio' },
            { role: 'article', text: 'PD-24' },
            { role: 'rate', text: '₹115' },
            { role: 'cost_code', text: 'MKT' },
          ],
          others: [
            [
              { role: 'shop', text: 'Silver Studio' },
              { role: 'article', text: 'ER-7' },
              { role: 'rate', text: '₹90' },
              { role: 'cost_code', text: 'AE' },
            ],
          ],
          currency: '₹',
          shopName: 'Silver Studio',
        };
        return {
          output: { message: { content: [{ text: JSON.stringify(look) }] } },
          usage: { inputTokens: 90, outputTokens: 30 },
        };
      }
      const draft = {
        supplier: 'Silver Studio',
        bill: 'INV-018',
        date: '2026-12-10',
        tax: 0,
        freight: 0,
        total: 538200,
        lines: [
          {
            sr: '01',
            name: 'Pearl drops',
            article: 'PD-24',
            colour: 'Ivory',
            cost: 41400,
            unit: 'packet',
            quantity: 13,
            pack: 12,
            amount: 538200,
            rate: 11500,
          },
        ],
      };
      return {
        output: { message: { content: [{ text: JSON.stringify(draft) }] } },
        usage: { inputTokens: 100, outputTokens: 20 },
      };
    };
  return { postgres, db };
}
module.exports = async function (actor, org, input, key, path = 'labels') {
  const { postgres, db } = await (ready ??= start());
  if (!actors.has(actor))
    actors.set(actor, postgres.seedOrganization({ orgId: org }));
  const { orgId, userId } = await actors.get(actor);
  if (org !== orgId) return [403, { code: 'FORBIDDEN' }];
  if (path === 'website') {
    const { Website } = require('../dist/website');
    const { websiteCommand } = require('@mba/contracts');
    const { sql } = require('drizzle-orm');
    const service = new Website(db, {
      accounts: { get: async () => ({ id: userId }) },
    });
    await db.withTenant({ orgId, userId }, async (tx) => {
      for (const feature of ['website_retail', 'website_trade'])
        await tx.execute(
          sql`insert into shop_entitlement(org_id,id,feature,source,ends_at,origin) values(${org},${randomUUID()},${feature},'grant',now()+interval '1 day',${org}) on conflict do nothing`,
        );
    });
    try {
      return [
        200,
        await service.command(
          {
            headers: { 'idempotency-key': key },
            id: randomUUID(),
            principal: { identity: { sub: actor } },
          },
          org,
          websiteCommand.parse(input),
        ),
      ];
    } catch (e) {
      return [
        e.getStatus?.() ?? 500,
        { code: e.problemCode ?? 'INTERNAL_ERROR' },
      ];
    }
  }
  const Controller =
    path === 'catalogue' ? Catalogue : path === 'billing' ? Billing : Purchases;
  const service = new Controller(db, {
    accounts: { get: async () => ({ id: userId }) },
  });
  const req = {
    headers: { 'idempotency-key': key },
    id: randomUUID(),
    principal: { identity: { sub: actor } },
  };
  const cmd = (
    path === 'catalogue'
      ? catalogueCommand
      : path === 'billing'
        ? billingCommand
        : labelCommand
  ).safeParse(input);
  if (!cmd.success) return [400, { code: 'INVALID_REQUEST' }];
  try {
    return [200, await service.submit(req, org, cmd.data)];
  } catch (e) {
    return [
      e.getStatus?.() ?? 500,
      { code: e.problemCode ?? 'INTERNAL_ERROR' },
    ];
  }
};

module.exports.public = async (headers, payload) => {
  const { db } = await (ready ??= start());
  const { Storefront } = require('../dist/website');
  try {
    return [
      200,
      await new Storefront(db).submit(
        { id: randomUUID(), headers },
        require('@mba/contracts').storefrontCommand.parse(payload),
      ),
    ];
  } catch (e) {
    return [
      e.getStatus?.() ?? 500,
      { code: e.problemCode ?? 'INTERNAL_ERROR' },
    ];
  }
};
