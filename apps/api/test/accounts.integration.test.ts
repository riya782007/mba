import { createHmac, generateKeyPairSync, randomUUID, sign } from 'node:crypto';

import {
  BedrockRuntimeClient,
  type ConverseCommand,
} from '@aws-sdk/client-bedrock-runtime';
import {
  CognitoIdentityProviderClient,
  CompleteWebAuthnRegistrationCommand,
  DeleteUserCommand,
  DeleteWebAuthnCredentialCommand,
  GetUserCommand,
  GlobalSignOutCommand,
  ListWebAuthnCredentialsCommand,
  StartWebAuthnRegistrationCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  accountViewSchema,
  billingView,
  dashboard,
  membership,
  organizationCreatedSchema,
  TERMS_VERSION,
} from '@mba/contracts';
import { createDatabase, migrateDatabase } from '@mba/db';
import {
  gstinCheckDigit,
  priceCounterBill,
  promotionsOn,
  type StoredPromotion,
} from '@mba/erp-core';
import { makeUser, startPostgres } from '@mba/testing';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { createAccessVerifier, requireRecentAuth } from '../src/access-token';
import { createApplication } from '../src/application';
import { createCognitoProvider } from '../src/cognito-account';
import { restock as stockPlan } from '../src/erp-reports';
import { lookup, searchStyles } from '../src/erp-stock';
import { createLogger } from '../src/logging';

const pool = 'ap-south-1_TestPool';
const clientId = 'testapplication';
const issuer = 'https://cognito-idp.ap-south-1.amazonaws.com/' + pool;
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = pair.publicKey.export({ format: 'jwk' });
if (!key.n || !key.e) throw new Error('Test signer requires an RSA public key');
const verifier = createAccessVerifier(pool, clientId);
verifier.cacheJwks({
  keys: [
    { kty: 'RSA', alg: 'RS256', kid: 'test', use: 'sig', e: key.e, n: key.n },
  ],
});
const now = () => Math.floor(Date.now() / 1000);
function bearer(
  sub: string,
  extra: Record<string, unknown> = {},
  privateKey = pair.privateKey,
) {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', kid: 'test' }),
  ).toString('base64url');
  const claims = {
    iss: issuer,
    sub,
    username: sub,
    token_use: 'access',
    client_id: clientId,
    auth_time: now(),
    scope: 'aws.cognito.signin.user.admin',
    iat: now(),
    exp: now() + 900,
    ...extra,
  };
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const message = header + '.' + body;
  return {
    authorization:
      'Bearer ' +
      message +
      '.' +
      sign('RSA-SHA256', Buffer.from(message), privateKey).toString(
        'base64url',
      ),
  };
}
type Identity = { sub: string; email: string; verified: boolean };
describe('authenticated account API', () => {
  let postgres: Awaited<ReturnType<typeof startPostgres>>;
  let db: ReturnType<typeof createDatabase>;
  let app: Awaited<ReturnType<typeof createApplication>>;
  let identity: Identity;
  let revoked = false;
  let rejectDeletion = false;
  const calls: string[] = [];
  const provider = createCognitoProvider('ap-south-1');
  beforeAll(async () => {
    // These tests check GST-inclusive plan amounts, as charged once
    // Newvora is registered.
    process.env.NEWVORA_GSTIN ??= '07AABCU9603R1ZX';
    vi.spyOn(
      CognitoIdentityProviderClient.prototype,
      'send',
    ).mockImplementation(async (command: unknown) => {
      if (command instanceof GetUserCommand) {
        calls.push('get');
        if (revoked)
          throw Object.assign(new Error('upstream private detail'), {
            name: 'NotAuthorizedException',
          });
        return {
          Username: identity.sub,
          UserAttributes: [
            { Name: 'sub', Value: identity.sub },
            { Name: 'email', Value: identity.email },
            { Name: 'email_verified', Value: String(identity.verified) },
            { Name: 'name', Value: 'Account fixture' },
          ],
        };
      }
      if (command instanceof DeleteUserCommand) {
        calls.push('delete');
        if (rejectDeletion) throw new Error('unavailable');
        return {};
      }
      if (command instanceof GlobalSignOutCommand) {
        calls.push('logout');
        revoked = true;
        return {};
      }
      if (command instanceof ListWebAuthnCredentialsCommand)
        return {
          Credentials: [
            {
              CredentialId: 'fixture',
              FriendlyCredentialName: 'Test passkey',
              CreatedAt: new Date(0),
            },
          ],
        };
      if (command instanceof StartWebAuthnRegistrationCommand)
        return {
          CredentialCreationOptions: {
            challenge: 'fixture',
            rp: { id: 'example.invalid' },
            user: { id: 'fixture' },
          },
        };
      if (command instanceof CompleteWebAuthnRegistrationCommand) {
        calls.push('register');
        return {};
      }
      if (command instanceof DeleteWebAuthnCredentialCommand) {
        calls.push('unregister');
        return {};
      }
      throw new Error('Unexpected Cognito operation');
    });
    postgres = await startPostgres();
    await migrateDatabase(postgres.migratorUrl);
    db = createDatabase(postgres.appUrl);
    app = await createApplication(db, createLogger('silent'), [], {
      accounts: db.accounts,
      provider,
      verifier,
    });
    await app.init();
  }, 180000);
  beforeEach(() => {
    const sub = randomUUID();
    identity = { sub, email: sub + '@example.invalid', verified: true };
    revoked = false;
    rejectDeletion = false;
    calls.length = 0;
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
    await db?.close();
    provider.close();
    await postgres?.stop();
  });
  function bootstrap(headers = bearer(identity.sub), payload = {}) {
    return app.inject({
      method: 'POST',
      url: '/v1/me/bootstrap',
      headers,
      payload,
    });
  }
  it('P4 keeps private prices and shop orders isolated and posts only one sale for the last piece', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    const service = randomUUID(),
      host = 'pearl.example.in',
      headers = bearer(identity.sub);
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    vi.stubEnv('STOREFRONT_SERVICE_SECRET', service);
    vi.stubEnv('STOREFRONT_BASE_DOMAIN', 'example.in');
    vi.stubEnv(
      'WEBSITE_ENCRYPTION_KEY',
      Buffer.alloc(32, 7).toString('base64'),
    );
    const actor = accountViewSchema.parse((await bootstrap(headers)).json());
    const scope = { orgId: shop, userId: actor.id };
    const manage = async (
      payload: Record<string, unknown>,
      expected = 200,
      path = 'website',
    ) => {
      const r = await app.inject({
        method: 'POST',
        url: '/v1/me/' + path + '/' + shop,
        headers: { ...headers, 'idempotency-key': randomUUID() },
        payload,
      });
      expect(r.statusCode, String(payload.action) + r.body.slice(0, 130)).toBe(
        expected,
      );
      return r.json();
    };
    const visit = async (
      payload: Record<string, unknown>,
      expected = 200,
      domain = host,
    ) => {
      const r = await app.inject({
        method: 'POST',
        url: '/v1/storefront',
        headers: { 'x-site-host': domain, 'x-site-service': service },
        payload,
      });
      expect(r.statusCode, String(payload.action) + r.body.slice(0, 130)).toBe(
        expected,
      );
      return r.json();
    };
    const settings = {
      action: 'settings',
      settings: { name: 'Pearl', slug: 'pearl', retail: true, trade: true },
      version: 0,
    };
    await manage(settings, 403);
    await postgres.addShopMember(shop, actor.id, 'owner');
    await manage(settings, 402);
    const catalogue = (x: Record<string, unknown>) =>
      manage(x, 200, 'catalogue');
    const rack = (await catalogue({ action: 'rack', code: 'A' })).id;
    const variant = (
      await catalogue({
        action: 'create',
        sku: 'SN012',
        name: 'Drop',
        article: '12',
        supplier: 'Studio',
        pack: 1,
        colour: 'Blue',
        polish: 'Gold',
        size: 'S',
        details: {
          style: 'Temple',
          category: 'Earrings',
          subcategory: 'Stud',
          tags: 'Pearl',
        },
        rate: 10000,
        aliases: [],
      })
    ).id;
    await catalogue({
      action: 'adjust',
      variant,
      rack,
      mode: 'opening',
      pieces: 1,
      version: 0,
      reason: 'Demo',
    });
    const product = (await catalogue({ action: 'view' })).items[0].product;
    await db.withTenant(scope, async (tx) => {
      await tx.execute(sql`update shop_entitlement set revoked_at=now()`);
      for (const feature of ['website_retail', 'website_trade', 'erp'])
        await tx.execute(
          sql`insert into shop_entitlement(org_id,id,feature,source,ends_at) values(${shop},${randomUUID()},${feature},'grant',now()+interval '1 day')`,
        );
    });
    await manage(settings);
    const browse = { action: 'catalogue', channel: 'retail' };
    await visit(browse, 404, 'other.example.in');
    await visit({ ...browse, channel: 'trade' }, 403);
    expect((await visit(browse)).items).toHaveLength(0);
    await manage({
      action: 'publish',
      products: [product],
      retail: true,
      trade: false,
    });
    const card = (await visit(browse)).items[0];
    expect(card.price).toBe(10000);
    expect(card).not.toHaveProperty('wholesale');
    const webhookSecret = randomUUID(),
      keySecret = randomUUID();
    const keys = await manage({
      action: 'keys',
      merchant: { keyId: 'rzp_test_fixture', webhookSecret, keySecret },
    });
    expect(JSON.stringify(await manage({ action: 'view' }))).not.toContain(
      keySecret,
    );
    let sequence = 0;
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () =>
        Response.json({
          id: 'order_demo' + ++sequence,
          amount: 18000,
          currency: 'INR',
          status: 'created',
        }),
      );
    try {
      const payload = {
        action: 'checkout',
        lines: [{ variant, pieces: 1 }],
        amount: 18000,
        buyer: {
          name: 'Sample',
          phone: '9000000000',
          address: 'Example Road 123456',
          state: '07',
        },
        key: randomUUID(),
      };
      await visit({ ...payload, amount: 1 }, 409);
      const first = await visit(payload),
        second = await visit({ ...payload, key: randomUUID() });
      expect((await visit(payload)).order).toBe(first.order);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const notify = async (order: string, payment: string, amount = 18000) => {
        const body = JSON.stringify({
          event: 'payment.captured',
          payload: {
            payment: {
              entity: {
                id: payment,
                order_id: order,
                currency: 'INR',
                amount,
                status: 'captured',
              },
            },
          },
        });
        return app.inject({
          method: 'POST',
          url: '/v1/webhooks/website/' + shop + '/' + keys.id,
          payload: body,
          headers: {
            'content-type': 'application/json',
            'x-razorpay-signature': createHmac('sha256', webhookSecret)
              .update(body)
              .digest('hex'),
          },
        });
      };
      for (const x of [first, second, first])
        expect((await notify(x.provider, 'pay_' + x.provider)).statusCode).toBe(
          200,
        );
      const track = { action: 'track', order: first.order, token: first.token };
      expect((await visit(track)).state).toBe('paid');
      await visit({ ...track, token: second.token }, 404);
      const counts = () =>
        db.withTenant(
          scope,
          async (tx) =>
            (
              await tx.execute(
                sql`select (select sum(pieces)::int from stock) pieces,(select count(*)::int from bill) bills,(select count(*)::int from billing_entry) entries`,
              )
            ).rows[0],
        );
      expect(await counts()).toEqual({ pieces: 1, bills: 0, entries: 0 });
      // The ERP takes website sales at the store the shop picks.
      const erp = async (x: Record<string, unknown>, expected = 200) => {
        const r = await app.inject({
          method: 'POST',
          url: '/v1/me/erp/' + shop,
          headers,
          payload: x,
        });
        expect(r.statusCode, String(x.action) + r.body.slice(0, 160)).toBe(
          expected,
        );
        return r.json();
      };
      const ist = new Date(Date.now() + 19800000);
      const fy = ist.getUTCFullYear() - (ist.getUTCMonth() < 3 ? 1 : 0);
      const unit = (
        await erp({
          action: 'unit',
          code: 'DL',
          legalName: 'Pearl Studio',
          stateCode: '07',
        })
      ).id;
      const godown = (
        await erp({
          action: 'site',
          unit,
          code: 'WEB1',
          name: 'Online godown',
          kind: 'warehouse',
          stateCode: '07',
        })
      ).id;
      const office = (
        await erp({
          action: 'site',
          unit,
          code: 'HO',
          name: 'Head office',
          kind: 'head_office',
          stateCode: '07',
        })
      ).id;
      await erp({
        action: 'series',
        unit,
        docType: 'pos_bill',
        fiscalYear: fy + '-' + String(fy + 1).slice(-2),
        prefix: 'WB/',
        width: 4,
      });
      const web = {
        action: 'channel',
        channel: 'website',
        site: godown,
        active: true,
        version: 0,
      };
      expect((await erp({ ...web, site: office }, 422)).code).toBe(
        'NOT_A_STOCK_SITE',
      );
      expect((await erp(web)).version).toBe(1);
      expect((await erp(web, 409)).code).toBe('VERSION_CONFLICT');
      const decisions = await Promise.all(
        [first, second].map((x) => manage({ action: 'accept', id: x.order })),
      );
      expect(decisions.map((x) => x.state).sort()).toEqual([
        'accepted',
        'shortage',
      ]);
      const loser = decisions[0].state === 'shortage' ? first : second;
      expect((await manage({ action: 'reject', id: loser.order })).state).toBe(
        'refund_due',
      );
      expect(await counts()).toEqual({ pieces: 0, bills: 1, entries: 2 });
      // The item isn't in the ERP yet: the website sale still went through,
      // and the ERP lists it with its reason until it's tried again.
      const winner = loser === first ? second : first;
      expect(decisions.find((d) => d.state === 'accepted')?.erp).toBe('failed');
      let sync = await erp({ action: 'channelSales' });
      expect(sync.counts).toEqual({ posted: 0, failed: 1, skipped: 0 });
      expect(sync.channels).toMatchObject([
        { channel: 'website', siteCode: 'WEB1', active: true },
      ]);
      expect(sync.sales).toMatchObject([
        { order: winner.order, status: 'failed', problem: 'ITEM_NOT_IN_ERP' },
      ]);
      expect(sync.sales[0].reference).toMatch(/^CM\//);
      expect(await erp({ action: 'shopLinks' })).toMatchObject({
        failed: 1,
        channels: ['website'],
      });
      // Books on: the retried sale posts its journal straight away.
      await erp({ action: 'financeSetup' });
      await erp({ action: 'catalogueImport', dryRun: false, hsn: '7117' });
      const retried = await erp({
        action: 'channelRetry',
        id: sync.sales[0].id,
      });
      expect(retried.status).toBe('posted');
      expect(
        (await erp({ action: 'channelRetry', id: sync.sales[0].id }, 409)).code,
      ).toBe('ALREADY_POSTED');
      expect(await erp({ action: 'shopLinks' })).toMatchObject({ failed: 0 });
      sync = await erp({ action: 'channelSales', status: 'failed' });
      expect(sync.counts).toEqual({ posted: 1, failed: 0, skipped: 0 });
      expect(sync.sales).toEqual([]);
      const posted = await db.withTenant(
        scope,
        async (tx) =>
          (
            await tx.execute(
              sql`select b.doc_no no,b.channel,b.payable::int payable,b.client_ref ref,b.day_id "dayId",(select sum(qty)::int from erp_bill_line where bill_id=b.id) qty,(select string_agg(mode||':'||amount,',') from erp_bill_tender where bill_id=b.id) tenders,(select count(*)::int from erp_stock_deficit where bill_id=b.id) deficits,(select count(*)::int from erp_outbox where doc_id=b.id and event='bill.posted' and processed_at is not null) events,(select count(*)::int from erp_journal where source_type='pos_bill' and source_id=b.id) journals from erp_bill b`,
            )
          ).rows,
      );
      expect(posted).toEqual([
        {
          no: expect.stringMatching(/^WB\/0001$/),
          channel: 'website',
          payable: 18000,
          ref: 'web-' + winner.order,
          dayId: null,
          qty: 1,
          tenders: 'upi:18000',
          // The ERP had no stock for it yet: the shortfall is listed.
          deficits: 1,
          events: 1,
          journals: 1,
        },
      ]);
      // Accepting the same order again changes nothing.
      expect((await manage({ action: 'accept', id: winner.order })).state).toBe(
        'accepted',
      );
      expect((await erp({ action: 'channelSales' })).counts).toEqual({
        posted: 1,
        failed: 0,
        skipped: 0,
      });
      await visit({ ...payload, key: randomUUID() }, 409);
      await db.withTenant(scope, (tx) =>
        tx.execute(sql`update shop_entitlement set revoked_at=now()`),
      );
      await visit(browse, 402);
      await visit(track);
    } finally {
      fetchMock.mockRestore();
      vi.unstubAllEnvs();
    }
  }, 90000);

  it('P3 edits, guarded imports, mixed payments, FIFO reversal and independent role grants', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const headers = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    const send = (
      payload: Record<string, unknown>,
      key = randomUUID(),
      path = 'catalogue',
    ) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/' + path + '/' + shop,
        headers: { ...headers, 'idempotency-key': key },
        payload,
      });
    const call = async (
      payload: Record<string, unknown>,
      key = randomUUID(),
      path = 'catalogue',
    ) => {
      const r = await send(payload, key, path);
      expect(
        r.statusCode,
        JSON.stringify([payload.action, r.body.slice(0, 150)]),
      ).toBe(200);
      return r.json();
    };
    const view = { action: 'view' };
    expect((await send(view)).statusCode).toBe(403);
    await postgres.addShopMember(shop, actor.id, 'owner');
    const rack = (await call({ action: 'rack', code: 'A' })).id;
    const details = {
      style: 'Temple',
      category: 'Earrings',
      subcategory: 'Stud',
      tags: 'Pearl',
    };
    const create = {
      action: 'create',
      sku: 'SN012',
      name: 'Drop',
      article: '12',
      supplier: 'Studio',
      pack: 5,
      colour: 'Blue',
      polish: 'Gold',
      size: 'S',
      details,
      rate: 10000,
      aliases: ['OLD1'],
    };
    const variant = (await call(create)).id;
    expect(
      (await send({ ...create, sku: 'OLD1', aliases: [] })).statusCode,
    ).toBe(409);
    const item = async () => (await call({ ...view, query: 'old1' })).items[0];
    const initial = await item();
    expect(initial.id).toBe(variant);
    const vis = {
      action: 'visibility',
      targets: [{ id: variant, version: initial.version }],
      visible: true,
      hideOos: true,
    };
    expect(
      (
        await send({
          ...vis,
          targets: [...vis.targets, { id: randomUUID(), version: 1 }],
        })
      ).statusCode,
    ).toBe(409);
    await call(vis);
    expect((await item()).shown).toBe(false);
    const bill = (x: Record<string, unknown>) =>
      call(x, randomUUID(), 'billing');
    const { config } = await bill(view);
    await bill({
      action: 'settings',
      version: 0,
      config: {
        ...config,
        methods: [...config.methods, { name: 'Bank', kind: 'bank' }],
      },
    });
    const receipt = {
      action: 'purchase',
      supplier: 'Studio',
      bill: '22',
      date: '2026-12-10',
      packing: 0,
      shipping: 0,
      tax: 0,
      adjustment: 0,
      payments: [
        { account: 'Cash', amount: 5000 },
        { account: 'Bank', amount: 5000 },
      ],
      lines: [{ variant, rack, quantity: 2, pack: 5, cost: 5000 }],
    };
    const result = await call(receipt);
    expect(result.due).toBe(0);
    expect((await item()).shown).toBe(true);
    const customer = (await bill({ action: 'customer', name: 'Sample' })).id;
    const input = {
      customer,
      counter: 'Main',
      salesperson: 'Sample',
      lines: [{ variant, rack, rate: 10000, pieces: 4 }],
    };
    await bill({ action: 'save', kind: 'cash', input });
    const line = (await call({ action: 'purchases' })).documents[0].lines[0].id;
    await call({
      action: 'supplierReturn',
      line,
      rack,
      reason: 'Chipped',
      pieces: 2,
      tax: 0,
      charges: 0,
    });
    await call({ ...receipt, bill: '23' });
    const cancel = { action: 'cancel', id: result.id, reason: 'Reversed' };
    const key = randomUUID();
    expect((await call(cancel, key)).credit).toBe(4000);
    expect((await call(cancel, key)).credit).toBe(4000);
    expect(
      (await send({ ...cancel, reason: 'Different' }, key)).statusCode,
    ).toBe(409);
    expect((await item()).available).toBe(10);
    const other = (await call({ action: 'rack', code: 'B' })).id;
    const opening = {
      action: 'adjust',
      variant,
      rack: other,
      mode: 'opening',
      pieces: 1,
      version: 0,
      reason: 'New',
    };
    await call(opening);
    expect((await send(opening)).statusCode).toBe(409);
    const move = {
      action: 'move',
      variant,
      rack: other,
      toRack: rack,
      toVariant: variant,
      pieces: 1,
      reason: 'Front',
    };
    const competing = await Promise.all([send(move), send(move)]);
    expect(competing.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await item()).available).toBe(11);
    await call({
      action: 'openReturn',
      variant,
      rack,
      supplier: 'Studio',
      reason: 'Old stock',
      pieces: 1,
      credit: 50,
    });
    expect((await item()).available).toBe(10);
    const file = {
      action: 'import',
      mode: 'count',
      reason: 'Daily',
      format: 'csv',
      data: 'sku,rack,pieces\nSN012,A,3\nOLD1,A,4',
    };
    expect((await send(file)).statusCode).toBe(409);
    expect((await item()).available).toBe(10);
    const policy = {
      ...(await call(view)).config,
      grants: { member: ['read', 'count', 'add', 'print'] },
    };
    const token = (await call({ action: 'preview', config: policy })).token;
    await call({ action: 'settings', token, config: policy, version: 0 });
    identity = {
      ...identity,
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
    };
    const staff = bearer(identity.sub),
      employee = accountViewSchema.parse((await bootstrap(staff)).json());
    await postgres.addShopMember(shop, employee.id, 'member');
    const delegated = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/catalogue/' + shop,
        headers: { ...staff, 'idempotency-key': randomUUID() },
        payload,
      });
    const visible = (await delegated(view)).json();
    expect(visible.items[0].cost).toBeNull();
    expect(visible.config.grants).toEqual({});
    const version = visible.items[0].positions.find(
      (p: { rack: string }) => p.rack === rack,
    ).version;
    for (const cmd of [
      { action: 'purchases' },
      { action: 'preview', config: policy },
      vis,
      move,
      { action: 'print', variant, pack: 1, copies: 1, counter: 'Main' },
      { ...opening, rack, version, mode: 'count', pieces: 0 },
    ]) {
      expect((await delegated(cmd)).statusCode, cmd.action).toBe(403);
    }
    expect(
      (
        await delegated({
          ...opening,
          rack,
          version,
          mode: 'count',
          pieces: 12,
        })
      ).statusCode,
    ).toBe(200);
  }, 30000);
  it('staff count colours and print a bill the owner priced, without seeing the bill', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const owner = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(owner)).json());
    await postgres.addShopMember(shop, actor.id, 'owner');
    const send = (
      headers: Record<string, string>,
      payload: Record<string, unknown>,
    ) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/labels/' + shop,
        headers: { ...headers, 'idempotency-key': randomUUID() },
        payload,
      });
    const call = async (
      headers: Record<string, string>,
      payload: Record<string, unknown>,
    ) => {
      const r = await send(headers, payload);
      expect(r.statusCode, r.body.slice(0, 200)).toBe(200);
      return r.json();
    };
    await call(owner, { action: 'rack', code: 'A' });
    const shopView = await call(owner, { action: 'view', counter: 'Main' });
    // Counter staff may print labels, nothing else: no costs, no bills.
    await call(owner, {
      action: 'settings',
      version: shopView.version,
      config: { ...shopView.config, grants: { member: ['labels.print'] } },
    });
    const bill = {
      supplier: 'Best Art Jewellery',
      bill: 'BA-9',
      date: '2027-01-01',
      rack: 'A',
      tax: 0,
      freight: 0,
      lines: [
        {
          sr: '1',
          name: 'Kundan Necklace',
          article: 'BSKN001',
          supplierArticle: '1000',
          colour: '',
          unit: 'piece',
          quantity: 6,
          cost: 25000,
          rate: 59900,
          amount: 150000,
        },
        {
          sr: '2',
          name: 'Ethnic Earrings',
          article: 'BSEE001',
          colour: 'red',
          unit: 'piece',
          quantity: 2,
          cost: 9000,
          rate: 19900,
        },
      ],
    };
    const { id } = await call(owner, {
      action: 'handoff',
      counter: 'Main',
      input: bill,
    });
    // The owner's own draft is not replaced by the bill waiting at the counter.
    expect(
      (await call(owner, { action: 'view', counter: 'Main' })).draft,
    ).toBeFalsy();
    identity = {
      ...identity,
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
    };
    const staff = bearer(identity.sub),
      employee = accountViewSchema.parse((await bootstrap(staff)).json());
    await postgres.addShopMember(shop, employee.id, 'member');
    // Staff cannot price, save or send bills themselves.
    expect(
      (await send(staff, { action: 'handoff', counter: 'Main', input: bill }))
        .statusCode,
    ).toBe(403);
    const waiting = await call(staff, { action: 'counting', counter: 'Main' });
    expect(waiting.bills).toHaveLength(1);
    const seen = JSON.stringify(waiting);
    for (const secret of [
      'Best Art',
      'BA-9',
      '25000',
      '59900',
      '150000',
      '1000',
      'cost',
      'rate',
      'amount',
    ])
      expect(seen).not.toContain(secret);
    expect(waiting.bills[0].lines[0]).toMatchObject({
      line: 0,
      name: 'Kundan Necklace',
      article: 'BSKN001',
      quantity: 6,
    });
    const staffView = await call(staff, { action: 'view', counter: 'Main' });
    const count = (colours: { colour: string; quantity: number }[]) =>
      send(staff, {
        action: 'counted',
        id,
        version: staffView.version,
        counter: 'Main',
        splits: [{ line: 0, colours }],
      });
    const wrong = await count([
      { colour: 'green', quantity: 2 },
      { colour: 'maroon', quantity: 3 },
    ]);
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json().code).toBe('COUNT_MISMATCH');
    const done = await count([
      { colour: 'green', quantity: 2 },
      { colour: 'maroon', quantity: 4 },
    ]);
    expect(done.statusCode, done.body).toBe(200);
    // Only what to print comes back, no money.
    expect(done.json()).toEqual({ pieces: 8, stickers: 8 });
    expect(
      (await call(staff, { action: 'counting', counter: 'Main' })).bills,
    ).toEqual([]);
    const stock = await db.withTenant(
      { orgId: shop, userId: actor.id },
      async (tx) =>
        (
          await tx.execute(
            sql`select p.article,v.colour,v.cost_paise::int cost,sum(s.pieces)::int pieces from product p join variant v on v.product_id=p.id join stock s on s.variant_id=v.id group by p.article,v.colour,v.cost_paise order by p.article,v.colour`,
          )
        ).rows,
    );
    expect(stock).toEqual([
      { article: 'BSEE001', colour: 'red', cost: 9000, pieces: 2 },
      { article: 'BSKN001', colour: 'green', cost: 25000, pieces: 2 },
      { article: 'BSKN001', colour: 'maroon', cost: 25000, pieces: 4 },
    ]);
    const jobs = (await call(staff, { action: 'view', counter: 'Main' })).jobs;
    expect(jobs[0].total).toBe(8);
    // A second counting of the same bill is refused.
    expect((await count([{ colour: 'green', quantity: 6 }])).statusCode).toBe(
      404,
    );
    // The owner can take a waiting bill back to change it.
    const again = await call(owner, {
      action: 'handoff',
      counter: 'Main',
      input: { ...bill, bill: 'BA-10' },
    });
    const back = await call(owner, { action: 'takeBack', id: again.id });
    expect(back.input.bill).toBe('BA-10');
    expect(
      (await call(staff, { action: 'counting', counter: 'Main' })).bills,
    ).toEqual([]);
    expect(
      (await send(staff, { action: 'takeBack', id: again.id })).statusCode,
    ).toBe(403);
  });
  it('own codes: numbers run on, a repeat supplier number keeps its code, suppliers never clash', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const headers = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    await postgres.addShopMember(shop, actor.id, 'owner');
    const call = async (payload: Record<string, unknown>) => {
      const r = await app.inject({
        method: 'POST',
        url: '/v1/me/labels/' + shop,
        headers: { ...headers, 'idempotency-key': randomUUID() },
        payload,
      });
      expect(r.statusCode, r.body.slice(0, 200)).toBe(200);
      return r.json();
    };
    await call({ action: 'rack', code: 'A' });
    let version = 0;
    const buy = async (
      supplier: string,
      bill: string,
      lines: { article: string; supplierArticle?: string; colour?: string }[],
    ) => {
      const r = await call({
        action: 'save',
        version,
        counter: 'Main',
        input: {
          supplier,
          bill,
          date: '2027-01-01',
          rack: 'A',
          tax: 0,
          freight: 0,
          lines: lines.map((l, i) => ({
            name: 'Kundan Necklace',
            colour: l.colour ?? '',
            sr: String(i + 1),
            quantity: 2,
            unit: 'piece',
            cost: 10000,
            rate: 25000,
            article: l.article,
            ...(l.supplierArticle !== undefined
              ? { supplierArticle: l.supplierArticle }
              : {}),
          })),
        },
      });
      version = (await call({ action: 'view', counter: 'Main' })).version;
      return r;
    };
    // First bill from Best Art: supplier number 1000 in two colours as BSKN001.
    await buy('Best Art Jewellery', 'BA-1', [
      { article: 'BSKN001', supplierArticle: '1000', colour: 'green' },
      { article: 'BSKN001', supplierArticle: '1000', colour: 'maroon' },
    ]);
    const looked = await call({
      action: 'codes',
      supplier: 'Best Art Jewellery',
      articles: ['1000', '2000'],
      prefixes: ['BSKN', 'BSEE'],
    });
    expect(looked).toEqual({
      known: { '1000': 'BSKN001' },
      next: { BSKN: 2, BSEE: 1 },
    });
    // Another supplier also writes 1000: a separate item with its own code.
    await buy('Sharma Arts', 'SH-9', [
      { article: 'SHKN001', supplierArticle: '1000' },
    ]);
    // Best Art sends 1000 again; a draft proposing a new code still gets the old one.
    await buy('Best Art Jewellery', 'BA-2', [
      { article: 'BSKN007', supplierArticle: '1000', colour: 'green' },
    ]);
    const items = await db.withTenant(
      { orgId: shop, userId: actor.id },
      async (tx) =>
        (
          await tx.execute(
            sql`select u.name supplier,p.article,v.colour,sum(s.pieces)::int pieces from product p join supplier u on u.id=p.supplier_id join variant v on v.product_id=p.id join stock s on s.variant_id=v.id group by u.name,p.article,v.colour order by u.name,v.colour`,
          )
        ).rows,
    );
    expect(items).toEqual([
      {
        supplier: 'Best Art Jewellery',
        article: 'BSKN001',
        colour: 'green',
        pieces: 4,
      },
      {
        supplier: 'Best Art Jewellery',
        article: 'BSKN001',
        colour: 'maroon',
        pieces: 2,
      },
      { supplier: 'Sharma Arts', article: 'SHKN001', colour: '', pieces: 2 },
    ]);
    // Item codes are saved with the shop settings and shown to bill savers.
    const before = await call({ action: 'view', counter: 'Main' });
    await call({
      action: 'settings',
      version: before.version,
      config: { ...before.config, itemCodes: { 'kundan necklace': 'KN' } },
    });
    expect((await call({ action: 'view', counter: 'Main' })).itemCodes).toEqual(
      { 'kundan necklace': 'KN' },
    );
  });
  it('P3 labels-only unlock and revocation retain every original row', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const headers = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    const send = (
      payload: Record<string, unknown>,
      key = randomUUID(),
      path = 'catalogue',
    ) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/' + path + '/' + shop,
        headers: { ...headers, 'idempotency-key': key },
        payload,
      });
    const call = async (
      payload: Record<string, unknown>,
      key = randomUUID(),
      path = 'catalogue',
    ) => {
      const r = await send(payload, key, path);
      expect(
        r.statusCode,
        JSON.stringify([payload.action, r.body.slice(0, 150)]),
      ).toBe(200);
      return r.json();
    };
    const view = { action: 'view' };
    expect((await send(view)).statusCode).toBe(403);
    await postgres.addShopMember(shop, actor.id, 'owner');
    await call({ action: 'rack', code: 'A' }, randomUUID(), 'labels');
    const placed = await call(
      {
        action: 'save',
        version: 0,
        counter: 'Main',
        input: {
          supplier: 'Studio',
          bill: '1',
          date: '2026-12-10',
          rack: 'A',
          tax: 0,
          freight: 0,
          lines: ['Ring', 'Stud'].map((name, i) => ({
            name,
            article: name,
            colour: '',
            sr: String(i),
            quantity: i ? 1 : 50,
            unit: 'piece',
            cost: 5000,
            rate: 10000,
          })),
        },
      },
      randomUUID(),
      'labels',
    );
    const scope = { userId: actor.id, orgId: shop };
    const snapshot = () =>
      db.withTenant(
        scope,
        async (tx) =>
          (
            await tx.execute(
              sql`select to_jsonb(v) v,to_jsonb(p) p,to_jsonb(s) s,to_jsonb(m) m,to_jsonb(l) l,to_jsonb(j) j from variant v join product p on p.id=v.product_id join stock s on s.variant_id=v.id join stock_movement m on m.variant_id=v.id join purchase_line l on l.id=m.line_id left join print_job j on j.purchase_id=l.purchase_id order by v.id`,
            )
          ).rows,
      );
    const before = await snapshot();
    expect(before).toHaveLength(2);
    // Each bill row says which catalogue item it became, for its photo.
    expect(placed.lines).toEqual(
      ['Ring', 'Stud'].map((name) => {
        const row = before.find((r) => (r.p as { name: string }).name === name);
        const v = row?.v as {
          id: string;
          version: number;
          product_id: string;
        };
        return { variant: v.id, version: v.version, product: v.product_id };
      }),
    );
    const labelView = { action: 'view', counter: 'Main' };
    const ownerView = await call(labelView, randomUUID(), 'labels');
    expect(ownerView.photos).toBe(true);
    // Website plan but no website yet: the owner is sent to set it up.
    expect(ownerView.online).toEqual({
      ready: false,
      retail: false,
      trade: false,
      auto: false,
    });
    await db.withTenant(scope, async (tx) => {
      await tx.execute(
        sql`update shop_entitlement set revoked_at=now() where feature<>'ai_labels'`,
      );
    });
    // Without the Stock plan there is no catalogue to hold photos.
    const bare = await call(labelView, randomUUID(), 'labels');
    expect(bare.photos).toBe(false);
    const denied = await send(
      { action: 'write', variant: randomUUID() },
      randomUUID(),
      'labels',
    );
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe('FORBIDDEN');
    // No website plan: nothing to list on.
    expect(bare.online).toBeUndefined();
    expect((await send(view)).statusCode).toBe(402);
    await db.withTenant(scope, async (tx) => {
      await tx.execute(
        sql`update shop_entitlement set revoked_at=case when feature='catalogue_stock' then null else now() end`,
      );
    });
    const catalogue = await call(view);
    expect(catalogue.items).toHaveLength(2);
    const variant = catalogue.items[0].id;
    expect(
      (
        await call({
          action: 'print',
          variant,
          pack: 1,
          copies: 1,
          counter: 'Main',
        })
      ).queued,
    ).toBe(false);
    expect(await snapshot()).toEqual(before);
    await db.withTenant(scope, async (tx) => {
      await tx.execute(sql`update shop_entitlement set revoked_at=now()`);
    });
    expect((await send(view)).statusCode).toBe(402);
    expect(await snapshot()).toEqual(before);
  });
  it('P3 10,000 designs server p95', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const headers = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    const send = (
      payload: Record<string, unknown>,
      key = randomUUID(),
      path = 'catalogue',
    ) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/' + path + '/' + shop,
        headers: { ...headers, 'idempotency-key': key },
        payload,
      });
    const call = async (
      payload: Record<string, unknown>,
      key = randomUUID(),
      path = 'catalogue',
    ) => {
      const r = await send(payload, key, path);
      expect(
        r.statusCode,
        JSON.stringify([payload.action, r.body.slice(0, 150)]),
      ).toBe(200);
      return r.json();
    };
    const view = { action: 'view' };
    expect((await send(view)).statusCode).toBe(403);
    await postgres.addShopMember(shop, actor.id, 'owner');
    await postgres.seedCatalogue(shop);
    const clock = vi.spyOn(Date, 'now');
    try {
      for (const query of ['', 'झुमका Lotus 9876', 'DESA9876', 'OLDA9876']) {
        clock.mockReturnValue(Date.now() + 60000);
        const samples = [];
        for (let i = 0; i <= 100; i++) {
          const start = performance.now();
          const result = await call({ ...view, query });
          samples.push(performance.now() - start);
          expect(result.items).toHaveLength(query ? 1 : 24);
        }
        const cold = samples.shift();
        const p95 = samples.sort((a, b) => a - b)[94];
        console.info('catalogue performance', { query, cold, p95 });
        expect(p95).toBeLessThan(300);
      }
    } finally {
      clock.mockRestore();
    }
  }, 150000);
  it('P3 protects shop rates, replays a month and rejects stale counts', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const headers = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    const send = (
      payload: Record<string, unknown>,
      key = randomUUID(),
      path = 'catalogue',
    ) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/' + path + '/' + shop,
        headers: { ...headers, 'idempotency-key': key },
        payload,
      });
    const call = async (
      payload: Record<string, unknown>,
      key = randomUUID(),
      path = 'catalogue',
    ) => {
      const r = await send(payload, key, path);
      expect(
        r.statusCode,
        JSON.stringify([payload.action, r.body.slice(0, 150)]),
      ).toBe(200);
      return r.json();
    };
    const view = { action: 'view' };
    expect((await send(view)).statusCode).toBe(403);
    await postgres.addShopMember(shop, actor.id, 'owner');
    await call({ action: 'rack', code: 'A' }, randomUUID(), 'labels');
    await call(
      {
        action: 'save',
        version: 0,
        counter: 'Main',
        input: {
          supplier: 'Studio',
          bill: '1',
          date: '2026-12-10',
          rack: 'A',
          tax: 0,
          freight: 0,
          lines: ['Ring', 'Stud'].map((name, i) => ({
            name,
            article: name,
            colour: '',
            sr: String(i),
            quantity: i ? 1 : 50,
            unit: 'piece',
            cost: 5000,
            rate: 10000,
          })),
        },
      },
      randomUUID(),
      'labels',
    );
    const bill = (x: Record<string, unknown>) =>
      call(x, randomUUID(), 'billing');
    const list = await call(view);
    const ring = list.items.find((i: { name: string }) => i.name === 'Ring'),
      variant = ring.id,
      rack = list.racks[0].id;
    expect(ring).toMatchObject({ available: 50, rate: 10000 });
    const price = {
      action: 'price',
      variant,
      version: ring.version,
      base: 15000,
      overrides: {},
    };
    await call(price);
    expect((await send(price)).statusCode).toBe(409);
    expect(
      (await bill(view)).stock.find(
        (s: { variant: string }) => s.variant === variant,
      ).rate,
    ).toBe(33900);
    const config = {
      ...list.config,
      formula: { ...list.config.formula, retailEnding: false },
    };
    const preview = await call({ action: 'preview', config });
    expect(preview.count).toBe(1);
    const settings = {
      action: 'settings',
      config,
      version: 0,
      token: preview.token,
    };
    await call(settings);
    expect((await send(settings)).statusCode).toBe(409);
    const pos = await bill(view);
    expect(
      pos.stock.find((s: { variant: string }) => s.variant === variant).rate,
    ).toBe(33000);
    expect(
      (
        await call({
          action: 'print',
          variant,
          copies: 2,
          pack: 1,
          counter: 'Main',
        })
      ).queued,
    ).toBe(true);
    const customer = (await bill({ action: 'customer', name: 'Sample' })).id;
    const input = (pieces: number) => ({
      customer,
      counter: 'Desk',
      salesperson: 'Sales',
      lines: [{ variant, rack, rate: 33000, pieces }],
    });
    const other = (await call({ action: 'rack', code: 'B' })).id;
    const adjust = {
      action: 'adjust',
      variant,
      rack,
      mode: 'count',
      reason: 'Month',
      pieces: 50,
    };
    const position = async () =>
      (await call({ ...view, variant })).items[0].positions.find(
        (s: { rack: string }) => s.rack === rack,
      );
    const clock = vi.spyOn(Date, 'now');
    try {
      for (let day = 1; day <= 31; day++) {
        if (day % 6 === 1) clock.mockReturnValue(Date.now() + 60000);
        const estimate = await bill({
          action: 'save',
          kind: 'estimate',
          input: input(20),
        });
        const hold = await bill({ action: 'hold', ...estimate });
        const held = await position();
        expect(held.held).toBe(20);
        expect(
          (await send({ ...adjust, pieces: 19, version: held.version }))
            .statusCode,
        ).toBe(409);
        await call({ ...adjust, version: held.version });
        expect((await position()).available).toBe(30);
        const sale = await bill({
          action: 'convert',
          ...hold,
          kind: 'cash',
          input: input(4),
        });
        await bill({
          action: 'return',
          ...sale,
          index: 0,
          pieces: 1,
          reason: 'Size',
        });
        await call({
          action: 'move',
          variant,
          rack,
          toVariant: variant,
          toRack: other,
          pieces: 1,
          reason: 'Display',
        });
      }
    } finally {
      clock.mockRestore();
    }
    const file = {
      action: 'import',
      data: 'sku,rack,pieces\n' + ring.sku + ',A,100\n' + ring.sku + ',B,44',
      format: 'csv',
      reason: 'Closing',
      mode: 'count',
    };
    const dry = await call(file);
    expect((await position()).available).toBe(46);
    await call({ ...adjust, version: (await position()).version });
    expect((await send({ ...file, token: dry.token })).statusCode).toBe(409);
    const key = randomUUID(),
      post = { ...file, token: (await call(file)).token };
    await call(post, key);
    await call(post, key);
    expect((await position()).available).toBe(100);
    const receipt = {
      action: 'purchase',
      supplier: 'Studio',
      bill: 'PO-2',
      date: '2026-12-13',
      tax: 20,
      packing: 50,
      shipping: 30,
      adjustment: -10,
      payments: [{ account: 'Cash', amount: 400 }],
      lines: [{ variant, rack: other, quantity: 2, pack: 5, cost: 501 }],
    };
    const doc = await call(receipt);
    expect(doc.due).toBe(692);
    expect((await send(receipt)).statusCode).toBe(409);
    const line = (await call({ action: 'purchases' })).documents.find(
      (p: { id: string }) => p.id === doc.id,
    ).lines[0].id;
    const credit = {
      action: 'supplierReturn',
      line,
      rack: other,
      reason: 'Damaged',
      pieces: 2,
      tax: 0,
      charges: 0,
    };
    expect((await send({ ...credit, pieces: 11 })).statusCode).toBe(409);
    expect((await call(credit)).credit).toBe(200);
    expect(
      (await call({ action: 'cancel', id: doc.id, reason: 'Cancelled' }))
        .credit,
    ).toBe(802);
    expect(
      (await send({ action: 'cancel', id: doc.id, reason: 'Again' }))
        .statusCode,
    ).toBe(409);
    const ledger = await call({ action: 'ledger', variant });
    expect(ledger.rows[0].balance).toBe(144);
    await db.withTenant({ userId: actor.id, orgId: shop }, async (tx) => {
      expect(
        (await tx.execute(sql`select * from system_integrity`)).rows,
      ).toEqual([]);
      expect(
        (
          await tx.execute(
            sql`select * from (select sum(delta) over(partition by variant_id,rack_id order by seq) n from stock_movement) s where n<0`,
          )
        ).rows,
      ).toEqual([]);
      expect(
        (
          await tx.execute(
            sql`select operation_id from stock_movement where kind='move' group by 1 having sum(delta)<>0`,
          )
        ).rows,
      ).toEqual([]);
    });
  }, 120000);
  it('bills before stock entry: a counter sale goes below zero and only the owner settles it', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const owner = identity,
      headers = bearer(owner.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    await postgres.addShopMember(shop, actor.id, 'owner');
    const send = (
      payload: Record<string, unknown>,
      path: string,
      who = headers,
    ) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/' + path + '/' + shop,
        headers: { ...who, 'idempotency-key': randomUUID() },
        payload,
      });
    const call = async (
      payload: Record<string, unknown>,
      path = 'billing',
      who = headers,
    ) => {
      const r = await send(payload, path, who);
      expect(r.statusCode, String(payload.action) + r.body.slice(0, 160)).toBe(
        200,
      );
      return r.json();
    };
    const rack = (await call({ action: 'rack', code: 'A' }, 'catalogue')).id;
    const variant = (
      await call(
        {
          action: 'create',
          sku: 'CH360',
          name: 'Chain',
          article: '360',
          supplier: 'Studio',
          pack: 1,
          colour: 'Gold',
          polish: 'Gold',
          size: 'M',
          details: {
            style: 'Plain',
            category: 'Chain',
            subcategory: 'Chain',
            tags: '',
          },
          rate: 36000,
          aliases: [],
        },
        'catalogue',
      )
    ).id;
    const stockOf = async () =>
      (await call({ action: 'view' })).stock.filter(
        (x: { variant: string }) => x.variant === variant,
      );
    // Listed, never stocked: offered once, on the "no rack yet" place.
    let rows = await stockOf();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      location: '~UNASSIGNED',
      pieces: 0,
      rate: 36000,
    });
    const unassigned = rows[0].rack;
    const customer = (await call({ action: 'customer', name: 'Walk-in' })).id;
    const input = (pieces: number) => ({
      customer,
      counter: 'Main',
      salesperson: 'Owner',
      lines: [{ variant, rack: unassigned, rate: 36000, pieces }],
    });
    // The counter never stops: 3 sold before any stock was entered.
    const sale = await call({ action: 'save', kind: 'cash', input: input(3) });
    rows = await stockOf();
    expect(rows).toEqual([
      expect.objectContaining({ rack: unassigned, pieces: -3 }),
    ]);
    // A second sale takes it lower still.
    await call({ action: 'save', kind: 'cash', input: input(1) });
    expect((await stockOf())[0].pieces).toBe(-4);
    const more = await call({ action: 'save', kind: 'cash', input: input(2) });
    expect((await stockOf())[0].pieces).toBe(-6);
    await call({
      action: 'return',
      ...more,
      index: 0,
      pieces: 1,
      reason: 'Size',
    });
    expect((await stockOf())[0].pieces).toBe(-5);
    await call({
      action: 'void',
      ...more,
      version: 2,
      reason: 'Changed order',
    });
    expect((await stockOf())[0].pieces).toBe(-4);
    // Holding stock for an estimate still needs real stock.
    const estimate = await call({
      action: 'save',
      kind: 'estimate',
      input: input(1),
    });
    expect(
      (await send({ action: 'hold', ...estimate }, 'billing')).statusCode,
    ).toBe(409);
    // Goods arrive on rack A; the books net them against the shortfall.
    await call(
      {
        action: 'adjust',
        variant,
        rack,
        mode: 'opening',
        pieces: 10,
        version: 0,
        reason: 'Arrived',
      },
      'catalogue',
    );
    // Nothing else may push a rack below zero.
    const removeTooMany = await send(
      {
        action: 'adjust',
        variant,
        rack,
        mode: 'remove',
        pieces: 11,
        version: 1,
        reason: 'Test',
      },
      'catalogue',
    );
    expect(removeTooMany.statusCode).not.toBe(200);
    // Give the manager real move/import permissions so the denial tests the
    // shortfall rule, not a missing module grant.
    const policy = {
      ...(await call({ action: 'view' }, 'catalogue')).config,
      grants: { admin: ['read', 'count', 'import', 'move', 'add'] },
    };
    const preview = await call(
      { action: 'preview', config: policy },
      'catalogue',
    );
    await call(
      { action: 'settings', token: preview.token, config: policy, version: 0 },
      'catalogue',
    );
    // A manager may not settle the shortfall; the owner may.
    const manager = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = manager;
    const staff = accountViewSchema.parse(
      (await bootstrap(bearer(manager.sub))).json(),
    );
    await postgres.addShopMember(shop, staff.id, 'admin');
    const settle = {
      action: 'move',
      variant,
      rack,
      toVariant: variant,
      toRack: unassigned,
      pieces: 4,
      reason: 'Settle sold before stock',
    };
    const byManager = await send(settle, 'catalogue', bearer(manager.sub));
    identity = owner;
    expect(byManager.statusCode).toBe(403);
    expect(byManager.json().code).toBe('OWNER_SETTLES');
    await call({ ...settle, pieces: 1 }, 'catalogue');
    expect(
      (await stockOf()).find((r: { rack: string }) => r.rack === unassigned)
        .pieces,
    ).toBe(-3);
    await call({ ...settle, pieces: 3 }, 'catalogue');
    rows = await stockOf();
    expect(
      Object.fromEntries(
        rows.map((r: { rack: string; pieces: number }) => [r.rack, r.pieces]),
      ),
    ).toEqual({
      [rack]: 6,
      [unassigned]: 0,
    });
    // Voiding the first sale puts its 3 pieces back.
    await call({ action: 'void', ...sale, reason: 'Wrong item' });
    expect(
      (await stockOf()).find((r: { rack: string }) => r.rack === unassigned)
        .pieces,
    ).toBe(3);
    // A stock count can also clear a shortfall. Enforce ownership even if a
    // delegated CSV import was previewed and has a valid confirmation token.
    const counterSale = await call({
      action: 'save',
      kind: 'cash',
      input: {
        ...input(7),
        lines: [{ variant, rack, rate: 36000, pieces: 7 }],
      },
    });
    const file = {
      action: 'import',
      mode: 'count',
      reason: 'Evening count',
      format: 'csv',
      data: 'sku,rack,pieces\nCH360,A,1',
    };
    identity = manager;
    const grant = bearer(manager.sub);
    const proposed = await call(file, 'catalogue', grant);
    const denied = await send(
      { ...file, token: proposed.token },
      'catalogue',
      grant,
    );
    identity = owner;
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe('OWNER_SETTLES');
    expect(
      (await stockOf()).find((r: { rack: string }) => r.rack === rack).pieces,
    ).toBe(-1);
    await call({ action: 'void', ...counterSale, reason: 'Cancelled sale' });
    // Books and movements still agree.
    expect(
      (
        await db.withTenant({ orgId: shop, userId: actor.id }, (tx) =>
          tx.execute(sql`select * from stock_integrity`),
        )
      ).rows,
    ).toEqual([]);
  }, 30000);
  it('bills only pieces taken, credits returns, cancels net, resyncs COD and races the last piece', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const headers = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    const send = (
      payload: Record<string, unknown>,
      key = randomUUID(),
      path = 'billing',
    ) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/' + path + '/' + shop,
        headers: { ...headers, 'idempotency-key': key },
        payload,
      });
    const call = async (
      payload: Record<string, unknown>,
      key = randomUUID(),
      path = 'billing',
    ) => {
      const r = await send(payload, key, path);
      expect(
        r.statusCode,
        JSON.stringify([payload.action, r.body.slice(0, 150)]),
      ).toBe(200);
      return r.json();
    };
    const view = { action: 'view' };
    expect((await send(view)).statusCode).toBe(403);
    await postgres.addShopMember(shop, actor.id, 'owner');
    expect((await send({ ...view, org: platform.orgId })).statusCode).toBe(400);
    await call({ action: 'rack', code: 'A' }, randomUUID(), 'labels');
    await call(
      {
        action: 'save',
        version: 0,
        counter: 'Main',
        input: {
          supplier: 'Studio',
          bill: '1',
          date: '2026-12-10',
          rack: 'A',
          tax: 0,
          freight: 0,
          lines: ['Ring', 'Stud'].map((name, i) => ({
            name,
            article: name,
            colour: '',
            sr: String(i),
            quantity: i ? 1 : 50,
            unit: 'piece',
            cost: 5000,
            rate: 10000,
          })),
        },
      },
      randomUUID(),
      'labels',
    );
    const stocks = (await call(view)).stock;
    const line = (name: string, pieces: number) => {
      const s = stocks.find((x: { name: string }) => x.name === name);
      return { variant: s.variant, rack: s.rack, rate: 10000, pieces };
    };
    const ring = line('Ring', 50),
      stud = line('Stud', 1);
    const customer = (await call({ action: 'customer', name: 'Sample' })).id;
    // The ERP copies billing counter bills at the store the shop picks.
    await db.withTenant({ orgId: shop, userId: actor.id }, (tx) =>
      tx.execute(
        sql`insert into shop_entitlement(org_id,id,feature,source,ends_at,note) values(${shop},${randomUUID()},'erp','grant',now()+interval '1 day','Test')`,
      ),
    );
    const erp = async (x: Record<string, unknown>) => {
      const r = await app.inject({
        method: 'POST',
        url: '/v1/me/erp/' + shop,
        headers,
        payload: x,
      });
      expect(r.statusCode, String(x.action) + r.body.slice(0, 160)).toBe(200);
      return r.json();
    };
    const ist = new Date(Date.now() + 19800000);
    const fy = ist.getUTCFullYear() - (ist.getUTCMonth() < 3 ? 1 : 0);
    const unit = (
      await erp({
        action: 'unit',
        code: 'MH',
        legalName: 'Sample Jewels',
        stateCode: '27',
      })
    ).id;
    const counterStore = (
      await erp({
        action: 'site',
        unit,
        code: 'CTR1',
        name: 'Counter store',
        kind: 'store_coco',
        stateCode: '27',
      })
    ).id;
    await erp({
      action: 'series',
      unit,
      docType: 'pos_bill',
      fiscalYear: fy + '-' + String(fy + 1).slice(-2),
      prefix: 'BK/',
      width: 4,
    });
    await erp({ action: 'catalogueImport', dryRun: false, hsn: '7117' });
    await erp({
      action: 'channel',
      channel: 'billing',
      site: counterStore,
      active: true,
      version: 0,
    });
    // Labels has received these pieces. Importing an item must not double
    // the physical stock or silently post a second purchase to ERP.
    const comparison = await erp({ action: 'shopLinks' });
    expect(comparison).toMatchObject({
      linked: 2,
      catalogueOnly: 0,
      stockGaps: 2,
      priceGaps: 0,
      channels: ['billing'],
    });
    expect(comparison.differences).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          shopQty: '50',
          erpQty: '0',
          shopPrice: '10000',
          erpPrice: '10000',
        }),
        expect.objectContaining({ shopQty: '1', erpQty: '0' }),
      ]),
    );
    expect(await erp({ action: 'shopLinks' })).toEqual(comparison);
    expect((await call(view)).stock).toEqual(stocks);
    // Only a distinct count comes back. A shared registration must not
    // disclose an identity, combine credit balances or confer consent.
    const registration = '27AAPFU0939F1ZV';
    await call({
      action: 'customer',
      name: 'Shop Buyer',
      state: '27',
      gstin: registration,
    });
    await erp({
      action: 'customer',
      name: 'ERP Buyer',
      code: 'DEALER',
      gstin: registration,
    });
    const common = await erp({ action: 'shopLinks' });
    expect(common.sharedGstins).toBe(1);
    expect(JSON.stringify(common)).not.toMatch(
      /27AAPFU0939F1ZV|Shop Buyer|ERP Buyer/,
    );

    const erpBills = () =>
      db.withTenant(
        { orgId: shop, userId: actor.id },
        async (tx) =>
          (
            await tx.execute(
              sql`select b.doc_no no,b.channel,b.payable::int payable,b.round_off::int "roundOff",(select sum(qty)::int from erp_bill_line where bill_id=b.id) qty,(select string_agg(mode||':'||amount,',' order by mode) from erp_bill_tender where bill_id=b.id) tenders,(select doc_no from erp_bill r where r.id=b.ref_bill_id) ref from erp_bill b order by b.doc_no`,
            )
          ).rows,
      );
    const input = {
      customer,
      counter: 'Main',
      salesperson: 'Operator',
      lines: [ring],
    };
    const estimate = await call({ action: 'save', kind: 'estimate', input });
    const hold = await call({ action: 'hold', ...estimate });
    const qty = async (name: string) =>
      (await call(view)).stock.find((x: { name: string }) => x.name === name)
        .pieces;
    expect(await qty('Ring')).toBe(0);
    const convert = {
      action: 'convert',
      ...hold,
      kind: 'cash',
      input: { ...input, lines: [line('Ring', 20)] },
    };
    const key = randomUUID();
    const sale = await call(convert, key);
    expect(await call(convert, key)).toEqual(sale);
    expect((await send(view, key)).statusCode).toBe(200);
    expect((await send(convert)).statusCode).toBe(409);
    expect(await qty('Ring')).toBe(30);
    const ret = {
      action: 'return',
      ...sale,
      index: 0,
      pieces: 3,
      reason: 'Size',
    };
    await call(ret);
    expect(await qty('Ring')).toBe(33);
    expect(
      (await call(view)).entries.reduce(
        (s: number, x: { amount: number }) => s + x.amount,
        0,
      ),
    ).toBe(170000);
    expect((await send({ ...ret, version: 2, pieces: 18 })).statusCode).toBe(
      422,
    );
    await call({ action: 'void', ...sale, version: 2, reason: 'Cancelled' });
    expect(await qty('Ring')).toBe(50);
    // Sale on account, a 3-piece credit note, then the rest reversed.
    expect(await erpBills()).toEqual([
      {
        no: 'BK/0001',
        channel: 'billing',
        payable: 200000,
        roundOff: 0,
        qty: 20,
        tenders: 'credit:200000',
        ref: null,
      },
      {
        no: 'BK/0002',
        channel: 'billing',
        payable: -30000,
        roundOff: 0,
        qty: -3,
        tenders: 'credit:-30000',
        ref: 'BK/0001',
      },
      {
        no: 'BK/0003',
        channel: 'billing',
        payable: -170000,
        roundOff: 0,
        qty: -17,
        tenders: 'credit:-170000',
        ref: 'BK/0001',
      },
    ]);
    const erpStock = () =>
      db.withTenant(
        { orgId: shop, userId: actor.id },
        async (tx) =>
          (
            await tx.execute(
              sql`select coalesce(sum(qty_left),0)::int layers,(select coalesce(sum(qty_left),0)::int from erp_stock_deficit) short from erp_stock_layer`,
            )
          ).rows[0],
      );
    // The ERP had no stock: the 20 sold were short, and the 20 that came
    // back settled the shortfall, leaving nothing over.
    expect(await erpStock()).toEqual({ layers: 0, short: 0 });
    expect((await erp({ action: 'channelSales' })).counts).toEqual({
      posted: 3,
      failed: 0,
      skipped: 0,
    });
    const order = await call({
      action: 'save',
      kind: 'order',
      mode: 'cod',
      input: { ...input, lines: [ring, stud] },
    });
    expect(await qty('Stud')).toBe(0);
    const edit = await call({ action: 'edit', ...order, input });
    expect(await qty('Stud')).toBe(1);
    const confirm = { action: 'confirm', ...edit, kind: 'cash' };
    const k = randomUUID();
    const receipts = await Promise.all([call(confirm, k), call(confirm, k)]);
    expect(receipts[0]).toEqual(receipts[1]);
    expect(await qty('Ring')).toBe(0);
    const last = {
      action: 'save',
      kind: 'cash',
      input: { ...input, lines: [stud] },
    };
    // Two counters bill the last piece at once: billing never stops at the
    // counter, so both go through and the count shows one piece short until
    // the owner settles it. Voiding the extra bill restores the count.
    const race = await Promise.all([send(last), send(last)]);
    expect(race.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(await qty('Stud')).toBe(-1);
    await call({ action: 'void', ...race[1]?.json(), reason: 'Billed twice' });
    expect(await qty('Stud')).toBe(0);
    expect(
      (
        await send({
          action: 'receive',
          customer,
          method: 'Cash',
          amount: 600000,
        })
      ).statusCode,
    ).toBe(422);
    const paymentKey = randomUUID();
    const partial = {
      action: 'receive',
      customer,
      method: 'Cash',
      amount: 501000,
    };
    await call(partial, paymentKey);
    await call(partial, paymentKey);
    expect(
      (await call(view)).entries.reduce(
        (s: number, x: { amount: number }) => s + x.amount,
        0,
      ),
    ).toBe(9000);
    expect(
      (await send({ ...partial, amount: 9000 }, paymentKey)).statusCode,
    ).toBe(422);
    await call({ ...partial, amount: 9000 });
    expect(
      (await call(view)).entries.reduce(
        (s: number, x: { amount: number }) => s + x.amount,
        0,
      ),
    ).toBe(0);
    // A sticker can only quote an actual job from this shop.
    await call({
      action: 'void',
      ...receipts[0],
      reason: 'Refund',
      refund: 'Cash',
    });
    const sku = stocks.find((s: { name: string }) => s.name === 'Ring')
      .sku as string;
    const sticker = (rate: number) => ({
      action: 'save',
      kind: 'estimate',
      input: {
        ...input,
        lines: [
          { ...ring, rate, pack: 1, pieces: 1, scan: `RJ2-${sku}-1-${rate}` },
        ],
      },
    });
    expect((await send(sticker(9999))).statusCode).toBe(422);
    const quoted = await call(sticker(10000));
    const reserved = await call({ action: 'hold', ...quoted });
    const released = await call({ action: 'resume', ...reserved });
    await call({ action: 'deny', ...released });
    const back = await call({
      action: 'save',
      kind: 'order',
      mode: 'backorder',
      input: { ...input, lines: [stud] },
    });
    expect(
      (await send({ action: 'confirm', ...back, kind: 'cash' })).statusCode,
    ).toBe(409);
    const sold = (await call(view)).documents.find(
      (d: { kind: string; total: number; state: string }) =>
        d.kind === 'cash' && d.total === 10000 && d.state === 'final',
    );
    const replacement = await call({
      action: 'replace',
      kind: 'cash',
      id: sold.id,
      version: sold.version,
      reason: 'Staff',
      input: { ...input, salesperson: 'Manager', lines: [stud] },
    });
    expect(await qty('Stud')).toBe(0);
    expect(
      (await call(view)).documents.find(
        (d: { id: string }) => d.id === replacement.id,
      ),
    ).toMatchObject({ due: 0, source: sold.id });
    await call({
      action: 'void',
      ...replacement,
      reason: 'Refund',
      refund: 'Cash',
    });
    expect(await qty('Stud')).toBe(1);
    const fulfil = await call({
      action: 'confirm',
      ...back,
      kind: 'cash',
      payments: [{ method: 'Cash', amount: 10000 }],
    });
    const dispatch = await call({
      action: 'dispatch',
      ...fulfil,
      carrier: 'Sample',
      tracking: 'ABC',
      delivered: false,
    });
    await call({
      action: 'dispatch',
      ...dispatch,
      carrier: 'Sample',
      tracking: 'ABC',
      delivered: true,
    });
    expect(await qty('Stud')).toBe(0);
    await call({
      action: 'debit',
      customer,
      amount: 200,
      reason: 'Previous balance',
    });
    await call({ ...partial, amount: 200 });
    await call({ ...partial, amount: 500, advance: true });
    const creditBill = await call({
      action: 'save',
      kind: 'cash',
      input: { ...input, lines: [{ ...ring, pieces: 1 }] },
    });
    expect(
      (await call(view)).documents.find(
        (d: { id: string }) => d.id === creditBill.id,
      ).due,
    ).toBe(9500);

    await db.withTenant({ orgId: shop, userId: actor.id }, async (tx) => {
      expect(
        (await tx.execute(sql`select * from system_integrity`)).rows,
      ).toEqual([]);
      expect(
        (
          await tx.execute(
            sql`select id from billing_journal group by id having sum(signed_paise)<>0`,
          )
        ).rows,
      ).toEqual([]);
    });
    const settings = {
      action: 'settings',
      version: 0,
      config: {
        ...(await call(view)).config,
        limit: 500,
        grants: {
          member: [
            'sell',
            'estimate',
            'discount',
            'override',
            'credit',
            'openReturn',
            'writeOff',
            'settings',
          ],
        },
      },
    };
    await call(settings);
    identity = {
      ...identity,
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
    };
    const staff = bearer(identity.sub),
      employee = accountViewSchema.parse((await bootstrap(staff)).json());
    await postgres.addShopMember(shop, employee.id, 'member');
    const delegated = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/billing/' + shop,
        headers: { ...staff, 'idempotency-key': randomUUID() },
        payload,
      });
    const restricted = (await delegated(view)).json();
    expect(restricted).toMatchObject({
      documents: [],
      entries: [],
      config: { grants: {} },
    });
    expect(JSON.stringify(restricted)).not.toContain('cost');
    const estimateAt = (rate: number, off: number) => ({
      action: 'save',
      kind: 'estimate',
      input: { ...input, lines: [{ ...ring, pieces: 1, rate, off }] },
    });
    expect((await delegated(estimateAt(10000, 500))).statusCode).toBe(200);
    for (const attempt of [
      settings,
      estimateAt(10000, 501),
      estimateAt(4999, 0),
      { ...estimateAt(10000, 0), kind: 'openReturn', reason: 'Return' },
      partial,
      { action: 'writeOff', ...creditBill, reason: 'Waive', amount: 1 },
    ]) {
      expect((await delegated(attempt)).statusCode).toBe(403);
    }
    const before = (await erp({ action: 'channelSales' })).counts;
    // A return with no original bill can't be an ERP return: it is listed.
    await call({
      action: 'save',
      kind: 'openReturn',
      reason: 'Old stock',
      input: { ...input, lines: [line('Ring', 1)] },
    });
    // Recording switched off: the sale and its credit note wait, and posting
    // the sale again brings its credit note along.
    await erp({
      action: 'channel',
      channel: 'billing',
      site: counterStore,
      active: false,
      version: 1,
    });
    const late = await call({
      action: 'save',
      kind: 'cash',
      input: { ...input, lines: [line('Ring', 1)] },
    });
    await call({
      action: 'return',
      ...late,
      index: 0,
      pieces: 1,
      reason: 'Size',
    });
    let synced = await erp({ action: 'channelSales', status: 'failed' });
    expect(synced.counts).toEqual({
      posted: before.posted,
      failed: 2,
      skipped: 1,
    });
    expect(
      synced.sales.map((x: { kind: string; problem: string }) => [
        x.kind,
        x.problem,
      ]),
    ).toEqual([
      ['return', 'SALE_NOT_IN_ERP'],
      ['sale', 'CHANNEL_OFF'],
      ['return', 'NO_ORIGINAL_BILL'],
    ]);
    await erp({
      action: 'channel',
      channel: 'billing',
      site: counterStore,
      active: true,
      version: 2,
    });
    const waitingSale = synced.sales.find(
      (x: { kind: string }) => x.kind === 'sale',
    );
    expect(
      (await erp({ action: 'channelRetry', id: waitingSale.id })).status,
    ).toBe('posted');
    synced = await erp({ action: 'channelSales', status: 'failed' });
    expect(synced.counts).toEqual({
      posted: before.posted + 2,
      failed: 0,
      skipped: 1,
    });
  }, 30000);
  it('billing styles: pakka only refuses estimates; kachha and pakka hides estimates from staff behind an owner code', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const headers = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    await postgres.addShopMember(shop, actor.id, 'owner');
    const send = (
      payload: Record<string, unknown>,
      who = headers,
      path = 'billing',
    ) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/' + path + '/' + shop,
        headers: { ...who, 'idempotency-key': randomUUID() },
        payload,
      });
    const call = async (
      payload: Record<string, unknown>,
      who = headers,
      path = 'billing',
    ) => {
      const r = await send(payload, who, path);
      expect(
        r.statusCode,
        JSON.stringify([payload.action, r.body.slice(0, 150)]),
      ).toBe(200);
      return r.json();
    };
    const view = { action: 'view' };
    await call({ action: 'rack', code: 'A' }, headers, 'labels');
    await call(
      {
        action: 'save',
        version: 0,
        counter: 'Main',
        input: {
          supplier: 'Studio',
          bill: '1',
          date: '2026-12-10',
          rack: 'A',
          tax: 0,
          freight: 0,
          lines: [
            {
              name: 'Ring',
              article: 'Ring',
              colour: '',
              sr: '1',
              quantity: 20,
              unit: 'piece',
              cost: 5000,
              rate: 10000,
            },
          ],
        },
      },
      headers,
      'labels',
    );
    const first = await call(view);
    const s = first.stock[0];
    const input = {
      counter: 'Main',
      salesperson: 'Operator',
      lines: [{ variant: s.variant, rack: s.rack, rate: 10000, pieces: 1 }],
    };
    expect(first.kachhaLock).toBeNull();
    // The code waits for the Kachha and pakka style to be saved.
    expect(
      (await send({ action: 'kachhaCode', code: '4321', minutes: 5 })).json(),
    ).toMatchObject({ code: 'STYLE_NOT_BOTH' });
    const style = (value: string, version: number) =>
      call({
        action: 'settings',
        version,
        config: {
          ...first.config,
          style: value,
          grants: { member: ['sell', 'history', 'hold', 'convert'] },
        },
      });
    await style('pakka', 0);
    expect(
      (await send({ action: 'save', kind: 'estimate', input })).json(),
    ).toMatchObject({ code: 'ESTIMATES_OFF' });
    await style('both', 1);
    await call({ action: 'save', kind: 'estimate', input });
    await call({
      action: 'save',
      kind: 'cash',
      input,
      payments: [{ method: 'Cash', amount: 10000 }],
    });
    const set = await call({ action: 'kachhaCode', code: '4321', minutes: 5 });
    // Setting the code leaves an open settings screen's version alone.
    expect(set.version).toBe(2);
    const owner = await call(view);
    expect(owner.kachhaLock).toEqual({ minutes: 5 });
    expect(JSON.stringify(owner)).not.toMatch(/"salt"|"hash"/);
    expect(owner.config.style).toBe('both');
    expect(owner.kachhaReport.today).toEqual({
      kachha: 10000,
      pakka: 10000,
      kachhaCount: 1,
      pakkaCount: 1,
    });
    // Saving the settings keeps the code.
    await style('both', 2);
    expect((await call(view)).kachhaLock).toEqual({ minutes: 5 });
    // Staff without the Estimate permission never receive kachha bills.
    identity = {
      ...identity,
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
    };
    const staff = bearer(identity.sub),
      employee = accountViewSchema.parse((await bootstrap(staff)).json());
    await postgres.addShopMember(shop, employee.id, 'member');
    const seen = await call(view, staff);
    expect(seen.documents.map((d: { kind: string }) => d.kind)).toEqual([
      'cash',
    ]);
    expect(seen.kachhaReport).toBeUndefined();
    expect(
      (await send({ action: 'unlock', code: '4321' }, staff)).statusCode,
    ).toBe(403);
    const original = owner.documents.find(
      (d: { kind: string }) => d.kind === 'estimate',
    );
    expect(
      (
        await send(
          { action: 'hold', id: original.id, version: original.version },
          staff,
        )
      ).statusCode,
    ).toBe(403);
    // A wrong code is refused and logged; the right one is logged as opened.
    expect(await call({ action: 'unlock', code: '1111' })).toMatchObject({
      opened: false,
    });
    expect(await call({ action: 'unlock', code: '4321' })).toMatchObject({
      opened: true,
    });
    const log = (await call(view)).kachhaReport.log.map(
      (l: { action: string }) => l.action,
    );
    expect(log).toEqual(
      expect.arrayContaining([
        'billing.unlock',
        'billing.kachhaCode',
        'billing.save',
      ]),
    );
    expect(log.filter((a: string) => a === 'billing.unlock')).toHaveLength(1);
    // Every bill is still in the records.
    await db.withTenant({ orgId: shop, userId: actor.id }, async (tx) => {
      expect(
        (await tx.execute(sql`select kind from bill order by kind`)).rows,
      ).toEqual([{ kind: 'cash' }, { kind: 'estimate' }]);
    });
    // Customers carry short codes, unique per shop, set when added or later.
    const ramesh = await call({
      action: 'customer',
      name: 'Ramesh Kumar',
      code: 'rk7',
    });
    const second = await call({ action: 'customer', name: 'Sita Devi' });
    expect(
      (
        await send({
          action: 'customerCode',
          customer: second.id,
          code: 'RK7',
        })
      ).json(),
    ).toMatchObject({ code: 'DUPLICATE' });
    await call({ action: 'customerCode', customer: second.id, code: 'SD2' });
    const coded = (await call(view)).customers;
    expect(
      coded.map((c: { id: string; code: string }) => [c.id, c.code]),
    ).toEqual(
      expect.arrayContaining([
        [ramesh.id, 'RK7'],
        [second.id, 'SD2'],
      ]),
    );
    // Suppliers carry short codes too, set on the purchase screen.
    await call(
      { action: 'supplierCode', supplier: 'studio', code: 'st1' },
      headers,
      'labels',
    );
    expect(
      (await call({ action: 'view', counter: 'Main' }, headers, 'labels'))
        .suppliers,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Studio', code: 'ST1' }),
      ]),
    );
    expect(
      (
        await send(
          { action: 'supplierCode', supplier: 'Nobody', code: 'NB1' },
          headers,
          'labels',
        )
      ).json(),
    ).toMatchObject({ code: 'INVALID_INPUT' });
    // Moving in: parties from another program, skipping ones already here,
    // and bill numbering that carries on from it.
    expect(
      await call({
        action: 'importParties',
        rows: [
          {
            type: 'customer',
            name: 'Mohan Stores',
            code: 'MS1',
            opening: 200000,
          },
          { type: 'customer', name: 'ramesh kumar' },
          { type: 'supplier', name: 'Kalpesh Bangles', code: 'KP1' },
        ],
      }),
    ).toMatchObject({ customers: 1, suppliers: 1, skipped: 1 });
    const moved = await call(view);
    const mohan = moved.customers.find(
      (c: { code: string }) => c.code === 'MS1',
    );
    expect(
      moved.entries
        .filter((e: { customer: string }) => e.customer === mohan.id)
        .reduce((n: number, e: { amount: number }) => n + e.amount, 0),
    ).toBe(200000);
    expect(
      (
        await send(
          { action: 'importParties', rows: [{ type: 'customer', name: 'X' }] },
          staff,
        )
      ).statusCode,
    ).toBe(403);
    await call({
      action: 'seriesStart',
      kind: 'estimate',
      counter: 'Main',
      next: 101,
    });
    // Numbering never moves back.
    expect(
      await call({
        action: 'seriesStart',
        kind: 'estimate',
        counter: 'Main',
        next: 50,
      }),
    ).toMatchObject({ next: 101 });
    const numbered = await call({ action: 'save', kind: 'estimate', input });
    expect(
      (await call(view)).documents.find(
        (d: { id: string }) => d.id === numbered.id,
      ).number,
    ).toMatch(/^EST\/[0-9]{2}-[0-9]{2}\/Main\/0101$/);
    // The owner voids old estimates in one go; they stay in the records.
    const open = (await call(view)).documents.find(
      (d: { id: string }) => d.id === numbered.id,
    );
    const before = (await call(view)).kachhaReport.today.kachhaCount;
    const pick = { estimates: [{ id: open.id, version: open.version }] };
    expect(
      (await send({ action: 'archive', ...pick, reason: 'Old' }, staff))
        .statusCode,
    ).toBe(403);
    expect(
      await call({ action: 'archive', ...pick, reason: 'Old' }),
    ).toMatchObject({
      id: shop,
      archived: 1,
    });
    const after = await call(view);
    expect(
      after.documents.find((d: { id: string }) => d.id === open.id),
    ).toMatchObject({ state: 'void', reason: 'Old' });
    expect(after.kachhaReport.today.kachhaCount).toBe(before - 1);
    expect(
      after.kachhaReport.log.map((l: { action: string }) => l.action),
    ).toContain('billing.archive');
    expect(after.kachhaReport.log).toContainEqual(
      expect.objectContaining({
        action: 'billing.archive',
        number: open.number,
        reason: 'Old',
      }),
    );
    const sale = after.documents.find(
      (d: { kind: string }) => d.kind === 'cash',
    );
    const ref = { id: original.id, version: original.version };
    expect(
      (
        await send({
          action: 'archive',
          reason: 'Invalid batch',
          estimates: [ref, { id: sale.id, version: sale.version }],
        })
      ).statusCode,
    ).toBe(409);
    // A mixed batch rolls back as a whole. Conversion moves value to sales once.
    await call({
      action: 'convert',
      ...ref,
      kind: 'cash',
      input,
      payments: [{ method: 'Cash', amount: 10000 }],
    });
    expect((await call(view)).kachhaReport.today).toEqual({
      kachha: 0,
      kachhaCount: 0,
      pakka: 20000,
      pakkaCount: 2,
    });
    // A second try on the same estimate is refused.
    expect(
      (await send({ action: 'archive', ...pick, reason: 'Old' })).statusCode,
    ).toBe(409);
  }, 30000);
  it('gates purchase approval, rolls back late errors and races normalized bills', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const headers = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    const send = (payload: Record<string, unknown>, key = randomUUID()) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/labels/' + shop,
        headers: { ...headers, 'idempotency-key': key },
        payload,
      });
    const line = {
      sr: '8',
      name: 'Ring',
      colour: 'Gold',
      article: 'R1',
      cost: 41400,
      rate: 11501,
      unit: 'packet',
      quantity: 13,
      pack: 12,
    };
    const bill = {
      supplier: 'Supplier',
      bill: 'B-01',
      date: '2026-12-10',
      rack: 'A1',
      lines: [line, { ...line, sr: '9' }],
      tax: 10,
      freight: 15,
    };
    const cmd = { action: 'save', version: 0, counter: 'Main', input: bill };
    expect((await send(cmd)).statusCode).toBe(403);
    await postgres.addShopMember(shop, actor.id, 'owner');
    expect((await send(cmd)).statusCode).toBe(422);
    expect((await send({ action: 'rack', code: 'A1' })).statusCode).toBe(200);
    for (const lines of [
      [line, { ...line, cost: 5000 }],
      [{ ...line, stickers: 5000 }, line],
      [{ ...line, pack: undefined }],
    ]) {
      expect(
        (await send({ ...cmd, input: { ...bill, lines } })).statusCode,
      ).toBe(422);
    }
    const keys = [randomUUID(), randomUUID()];
    const responses = await Promise.all(
      keys.map((k, i) =>
        send({ ...cmd, input: { ...bill, bill: i ? ' b-01 ' : bill.bill } }, k),
      ),
    );
    expect(responses.map((x) => x.statusCode).sort()).toEqual([200, 409]);
    const i = responses.findIndex((r) => r.statusCode === 200),
      receipt = responses[i]?.json();
    expect(receipt).toMatchObject({
      pieces: 312,
      stickers: 26,
      payable: 1076425,
      serial: 1,
    });
    expect(
      (
        await send(
          { ...cmd, input: { ...bill, bill: i ? ' b-01 ' : bill.bill } },
          keys[i],
        )
      ).json(),
    ).toEqual(receipt);
    expect(
      (await send({ ...cmd, input: { ...bill, bill: '2' } }, keys[i]))
        .statusCode,
    ).toBe(422);
    const state = (await send({ action: 'view', counter: 'Main' })).json();
    const lookup = {
      action: 'supplierArticle',
      supplier: ' supplier ',
      article: 'r1',
      colour: 'GOLD',
    };
    const matched = (await send(lookup)).json().stock;
    expect(matched).toMatchObject([
      { sku: state.stock[0].sku, pack: 12, rack: 'A1', name: 'Ring' },
    ]);
    expect(matched[0]).not.toHaveProperty('cost_paise');
    for (const other of [
      { supplier: 'Another' },
      { article: 'R01' },
      { colour: 'red' },
    ])
      expect((await send({ ...lookup, ...other })).json().stock).toEqual([]);
    expect(state.stock).toMatchObject([{ pieces: 312 }]);
    expect(state.jobs[0].snapshot).toMatchObject([
      { line: '8', copies: 13, p: { rate: 11501 } },
      { line: '9', copies: 13 },
    ]);
    expect(JSON.stringify(state.jobs)).not.toContain('41400');
    const otherBills = await Promise.all(
      ['B-02', 'B-03'].map((billNo) =>
        send({
          ...cmd,
          input: { ...bill, bill: billNo, lines: [{ ...line, stickers: 0 }] },
        }),
      ),
    );
    expect(otherBills.map((x) => x.statusCode)).toEqual([200, 200]);
    expect(
      (await send({ action: 'view', counter: 'Main' })).json().stock,
    ).toMatchObject([{ pieces: 624 }]);
    const job = state.jobs[0];
    const claims = await Promise.all(
      [1, 2].map(() => send({ action: 'claim', id: job.id, version: 1 })),
    );
    expect(claims.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(claims.find((r) => r.statusCode === 200)?.json()).toMatchObject({
      from: 0,
      to: 3,
    });
    expect(
      (await send({ action: 'claim', id: job.id, version: 2 })).statusCode,
    ).toBe(409);
    expect(
      (await send({ action: 'confirm', id: job.id, version: 2 })).statusCode,
    ).toBe(200);
  });
  it('rolls back draft closure on a bad bill and closes it once on approval', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const headers = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    await postgres.addShopMember(shop, actor.id, 'owner');
    const send = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/labels/' + shop,
        headers: { ...headers, 'idempotency-key': randomUUID() },
        payload,
      });
    await send({ action: 'rack', code: 'B2' });
    const head = {
      supplier: 'Demo',
      bill: 'B-19',
      date: '2026-12-10',
      rack: 'B2',
    };
    const row = { sr: '', name: 'Pearl', article: '', colour: '', unit: 'box' };
    const draft = await send({
      action: 'draft',
      version: 0,
      payload: {
        ...head,
        tax: '2.05',
        freight: '1.15',
        total: '243.20',
        lines: [
          {
            ...row,
            quantity: '2',
            pack: '10',
            cost: '120',
            rate: '75.01',
            stickers: '0',
            amount: '',
          },
        ],
      },
    });
    expect(draft.statusCode).toBe(200);
    const cmd = {
      action: 'save',
      version: 0,
      counter: 'Main',
      draft: draft.json().id,
      draftVersion: draft.json().version,
    };
    const line = {
      ...row,
      quantity: 2,
      pack: 10,
      cost: 12000,
      rate: 7501,
      stickers: 0,
      article: 'P',
    };
    const input = { ...head, tax: 205, freight: 115, lines: [line] };
    expect(
      (
        await send({
          ...cmd,
          input: { ...input, lines: [line, { ...line, cost: 12100 }] },
        })
      ).statusCode,
    ).toBe(422);
    const view = { action: 'view', counter: 'Main' };
    expect((await send(view)).json().draft.id).toBe(cmd.draft);
    const result = await send({ ...cmd, input });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toMatchObject({
      pieces: 20,
      stickers: 0,
      payable: 24320,
    });
    expect((await send(view)).json().draft).toBeUndefined();
    expect(
      (await send({ ...cmd, input: { ...input, bill: 'B-20' } })).statusCode,
    ).toBe(409);
  });
  it('keeps the owner code secret private and binds delegated access to the selected shop', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    vi.stubEnv('LABEL_CODE_MASTER_KEY', Buffer.alloc(32, 1).toString('base64'));
    const headers = bearer(identity.sub),
      owner = accountViewSchema.parse((await bootstrap(headers)).json());
    await postgres.addShopMember(shop, owner.id, 'owner');
    const request = (h: typeof headers, payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/labels/' + shop,
        headers: { ...h, 'idempotency-key': randomUUID() },
        payload,
      });
    const config = {
      margin: 124,
      consent: false,
      paidLimit: 0,
      grants: { viewer: ['labels.print', 'purchases.ai_save'] },
      terms: { 'sharma arts': { mult: 0.5, less: 10 } },
    };
    expect(
      (
        await request(headers, {
          action: 'settings',
          config: { ...config, terms: { x: { mult: 2, less: 95 } } },
          version: 0,
        })
      ).statusCode,
    ).toBe(400);
    const setup = {
      action: 'settings',
      key: 'ABCDEFGHIJ',
      config: {
        ...config,
        codeIn: 'rupees',
        copied: {
          at: '2027-01-01T06:30:00.000Z',
          labels: 2,
          lines: [
            { role: 'shop', text: 'Silver Studio', fixed: true, keep: true },
          ],
        },
      },
      version: 0,
    };
    expect(
      (
        await request(headers, {
          ...setup,
          config: { ...setup.config, codeIn: 'dollars' },
        })
      ).statusCode,
    ).toBe(400);
    expect((await request(headers, setup)).statusCode).toBe(200);
    expect((await request(headers, setup)).statusCode).toBe(409);
    expect((await request(headers, { action: 'probe' })).statusCode).toBe(403);
    const view = { action: 'view', counter: 'Main' };
    const own = await request(headers, view);
    expect(own.body).not.toContain(setup.key);
    // The owner's supplier terms reach everyone who may see costs.
    expect(own.json().terms).toEqual(config.terms);
    expect(own.json()).toMatchObject({
      coded: true,
      config: { codeIn: 'rupees', copied: { labels: 2 } },
    });
    identity = {
      ...identity,
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
    };
    const viewer = bearer(identity.sub),
      person = accountViewSchema.parse((await bootstrap(viewer)).json());
    await postgres.addShopMember(shop, person.id, 'viewer');
    const page = await request(viewer, view);
    expect(page.statusCode).toBe(200);
    expect(page.json().can).toEqual({
      print: true,
      save: false,
      design: false,
      owner: false,
      read: false,
    });
    // Costs are hidden from this role, so are the supplier terms.
    expect(page.json().terms).toEqual({});
    expect(page.json().config).toBeUndefined();
    for (const op of [
      setup,
      { action: 'rack', code: 'Bad' },
      { action: 'probe' },
      { action: 'photo', id: randomUUID() },
    ])
      expect((await request(viewer, op)).statusCode).toBe(403);
    vi.unstubAllEnvs();
  });
  it('routes approved shop photos automatically, charges per attempt and stops on a policy block', async () => {
    const shop = (await postgres.seedOrganization()).orgId;
    const headers = bearer(identity.sub);
    const actor = accountViewSchema.parse((await bootstrap(headers)).json());
    await postgres.addShopMember(shop, actor.id, 'owner');
    const request = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/labels/' + shop,
        headers: { ...headers, 'idempotency-key': randomUUID() },
        payload,
      });
    const data = (
      await sharp({
        create: { width: 180, height: 265, channels: 3, background: 'white' },
      })
        .jpeg()
        .toBuffer()
    ).toString('base64');
    const read = { action: 'read', data, expected: 1 };
    const key = 'synthetic-reader-key';
    const draft = {
      lines: [{ name: 'Ring', quantity: '२', cost: 10000, amount: 20000 }],
    };
    const answer = () =>
      Response.json({
        choices: [
          {
            message: { content: JSON.stringify(draft) },
            finish_reason: 'stop',
          },
        ],
        usage: { total_tokens: 432 },
      });
    const outbound = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(
        Response.json({
          choices: [{ message: { content: '{"lines":[]}' } }],
          usage: { total_tokens: 37 },
        }),
      )
      .mockImplementation(async () => answer());
    try {
      for (const [k, v] of Object.entries({
        AI_PROVIDER: 'bedrock',
        AWS_REGION: 'ap-south-1',
        NEWVORA_ORG_ID: (await postgres.seedOrganization()).orgId,
        LABEL_EXTERNAL_AI: 'true',
        LABEL_PROCESSING_APPROVED: 'true',
        AI_ALLOW_CROSS_REGION: 'true',
        GEMINI_API_KEY: key,
        DEEPSEEK_API_KEY: key,
        OPENAI_API_KEY: key,
        GROQ_API_KEY: key,
      }))
        vi.stubEnv(k, v);
      vi.stubGlobal('fetch', outbound);
      const config = {
        consent: true,
        margin: null,
        grants: {},
        paidLimit: 0,
        externalProcessing: true,
      };
      expect((await request(read)).statusCode).toBe(403);
      expect(
        (await request({ action: 'settings', version: 0, config })).statusCode,
      ).toBe(200);
      const view = await request({ action: 'view', counter: 'Main' });
      expect(view.json()).toMatchObject({
        reader: 'configured',
      });
      expect(view.body).not.toContain(key);
      expect(view.body).not.toMatch(/deepseek|groq|openai|gemini|bedrock/i);
      expect(
        (await request({ action: 'probe', provider: 'groq' })).statusCode,
      ).toBe(400);
      expect(outbound).not.toHaveBeenCalled();
      const result = await request(read);
      expect(result.json()).toMatchObject({
        lines: [{ quantity: 2, cost: 10000, amount: 20000 }],
      });
      expect(
        outbound.mock.calls.map(([url]) => new URL(String(url)).hostname),
      ).toEqual([
        'generativelanguage.googleapis.com',
        'api.deepseek.com',
        'api.deepseek.com',
        'api.deepseek.com',
      ]);
      const calls = await db.withTenant(
        { orgId: shop, userId: actor.id },
        async (tx) =>
          (
            await tx.execute(
              sql`select a.status,a.provider,a.tokens,u.cost_paise from ai_call a join usage_event u on a.id=u.id order by a.created_at`,
            )
          ).rows,
      );
      expect(calls).toMatchObject([
        {
          status: expect.stringMatching(/^failed:[a-z_]+$/),
          provider: 'gemini',
        },
        {
          status: 'failed:unreadable_reply',
          provider: 'deepseek',
          tokens: '37',
        },
        { status: 'ok', provider: 'deepseek', tokens: '432', cost_paise: null },
        { status: 'ok', provider: 'deepseek' },
      ]);
      outbound.mockClear();
      expect((await request({ action: 'probe' })).json()).toEqual({ ok: true });
      expect(outbound).toHaveBeenCalledOnce();
      outbound
        .mockClear()
        .mockResolvedValueOnce(
          Response.json({ promptFeedback: { blockReason: 'SAFETY' } }),
        );
      expect((await request(read)).statusCode).toBe(503);
      expect(outbound).toHaveBeenCalledOnce();
      expect(
        (
          await request({
            action: 'settings',
            version: 1,
            config: { ...config, consent: false },
          })
        ).statusCode,
      ).toBe(200);
      expect((await request(read)).statusCode).toBe(403);
      expect(outbound).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('reads a photo of the shop label, needs consent, and records the attempt', async () => {
    const shop = (await postgres.seedOrganization()).orgId;
    const headers = bearer(identity.sub);
    const actor = accountViewSchema.parse((await bootstrap(headers)).json());
    await postgres.addShopMember(shop, actor.id, 'owner');
    const request = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/labels/' + shop,
        headers: { ...headers, 'idempotency-key': randomUUID() },
        payload,
      });
    const data = (
      await sharp({
        create: { width: 320, height: 120, channels: 3, background: 'white' },
      })
        .jpeg()
        .toBuffer()
    ).toString('base64');
    const look = {
      shape: 'rat-tail',
      aspect: 6.5,
      code: 'code128',
      codeSide: 'left',
      fields: [
        { role: 'article', text: 'KN-2041' },
        { role: 'rate', text: '₹36,000' },
        { role: 'cost_code', text: 'ABX' },
        { role: 'made-up', text: 'Sale' },
      ],
      others: [
        [
          { role: 'article', text: 'KN-2042' },
          { role: 'cost_code', text: 'ABE' },
        ],
      ],
      currency: '₹',
      shopName: null,
    };
    const outbound = vi.fn<typeof fetch>().mockImplementation(async () =>
      Response.json({
        choices: [
          { message: { content: JSON.stringify(look) }, finish_reason: 'stop' },
        ],
        usage: { total_tokens: 210 },
      }),
    );
    try {
      for (const [k, v] of Object.entries({
        AI_PROVIDER: 'bedrock',
        NEWVORA_ORG_ID: (await postgres.seedOrganization()).orgId,
        AWS_REGION: 'ap-south-1',
        LABEL_EXTERNAL_AI: 'true',
        LABEL_PROCESSING_APPROVED: 'true',
        AI_ALLOW_CROSS_REGION: 'true',
        GEMINI_API_KEY: 'synthetic-reader-key',
        DEEPSEEK_API_KEY: 'synthetic-reader-key',
        OPENAI_API_KEY: 'synthetic-reader-key',
        GROQ_API_KEY: 'synthetic-reader-key',
      }))
        vi.stubEnv(k, v);
      vi.stubGlobal('fetch', outbound);
      outbound.mockResolvedValueOnce(
        Response.json({
          choices: [{ message: { content: '{}' } }],
          usage: { total_tokens: 33 },
        }),
      );
      const ask = { action: 'look', data, codes: ['KN-2041|36000'] };
      expect((await request(ask)).statusCode).toBe(403);
      expect(outbound).not.toHaveBeenCalled();
      await request({
        action: 'settings',
        version: 0,
        config: {
          consent: true,
          margin: null,
          grants: {},
          paidLimit: 0,
          externalProcessing: true,
        },
      });
      const result = await request(ask);
      expect(result.statusCode).toBe(200);
      expect(result.json()).toMatchObject({
        look: {
          shape: 'rat-tail',
          code: 'code128',
          fields: [
            { role: 'article', text: 'KN-2041' },
            { role: 'rate', text: '₹36,000' },
            { role: 'cost_code', text: 'ABX' },
            { role: 'other', text: 'Sale' },
          ],
          others: [
            [
              { role: 'article', text: 'KN-2042' },
              { role: 'cost_code', text: 'ABE' },
            ],
          ],
        },
        codes: ['KN-2041|36000'],
      });
      expect(outbound).toHaveBeenCalledTimes(2);
      expect(outbound.mock.calls[0]?.[0]).toEqual(outbound.mock.calls[1]?.[0]);
      const calls = await db.withTenant(
        { orgId: shop, userId: actor.id },
        async (tx) =>
          (
            await tx.execute(
              sql`select a.status,a.tokens from ai_call a join usage_event u on u.id=a.id order by a.tokens`,
            )
          ).rows,
      );
      expect(calls).toMatchObject([
        { status: 'failed:unreadable_reply', tokens: '33' },
        { status: 'ok', tokens: '210' },
      ]);

      // AI product page: a draft for one catalogue item, from its photo.
      vi.stubEnv('LABEL_PRIVATE_BUCKET', 'synthetic-private-bucket');
      const stored = new Map<string, Uint8Array>();
      const storage = vi
        .spyOn(S3Client.prototype, 'send')
        .mockImplementation(async (cmd: unknown) => {
          const input = (cmd as { input: { Key: string; Body?: Uint8Array } })
            .input;
          if (cmd instanceof PutObjectCommand) {
            stored.set(input.Key, input.Body ?? new Uint8Array());
            return {};
          }
          const body = stored.get(input.Key);
          return body
            ? { Body: { transformToByteArray: async () => body } }
            : {};
        });
      await request({ action: 'rack', code: 'A' });
      const saved = (
        await request({
          action: 'save',
          version: 1,
          counter: 'Main',
          input: {
            supplier: 'Studio',
            bill: 'W-1',
            date: '2026-12-10',
            rack: 'A',
            tax: 0,
            freight: 0,
            lines: [
              {
                name: 'Choker',
                article: 'KC-1',
                colour: 'Green',
                sr: '1',
                quantity: 1,
                unit: 'piece',
                cost: 50000,
                rate: 90000,
              },
            ],
          },
        })
      ).json();
      const placed = saved.lines[0] as { variant: string; version: number };
      const write = { action: 'write', variant: placed.variant };
      const before = outbound.mock.calls.length;
      const noPhoto = await request(write);
      expect(noPhoto.statusCode).toBe(422);
      expect(noPhoto.json().code).toBe('PHOTO_REQUIRED');
      expect(outbound.mock.calls.length).toBe(before);
      const photo = await app.inject({
        method: 'POST',
        url: '/v1/me/catalogue/' + shop,
        headers: { ...headers, 'idempotency-key': randomUUID() },
        payload: {
          action: 'photo',
          variant: placed.variant,
          version: placed.version,
          data,
        },
      });
      expect(photo.statusCode).toBe(200);
      const copy = {
        name: 'Green Kundan Choker',
        description: 'A green kundan choker for weddings and festive evenings.',
        category: 'Necklace Sets',
        subcategory: 'Choker',
        tags: ['kundan', 'green', 'bridal'],
      };
      outbound.mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: { content: JSON.stringify(copy) },
              finish_reason: 'stop',
            },
          ],
          usage: { total_tokens: 150 },
        }),
      );
      const drafted = await request(write);
      expect(drafted.statusCode).toBe(200);
      expect(drafted.json()).toEqual({
        copy: { ...copy, tags: 'kundan, green, bridal' },
      });
      // The prompt carries the shop's own facts, and the photo went with it.
      const sent = String(outbound.mock.calls.at(-1)?.[1]?.body ?? '');
      expect(sent).toContain('Choker');
      expect(sent).toContain('\\"colour\\":\\"green');
      // Nothing was saved to the item: it is only a draft.
      const item = await db.withTenant(
        { orgId: shop, userId: actor.id },
        async (tx) =>
          (
            await tx.execute(
              sql`select p.name,p.details from variant v join product p on p.id=v.product_id where v.id=${placed.variant}`,
            )
          ).rows[0],
      );
      expect(item?.name).toBe('Choker');
      const attempts = outbound.mock.calls.length;
      outbound.mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({ ...copy, tags: ['22k gold'] }),
              },
              finish_reason: 'stop',
            },
          ],
          usage: { total_tokens: 80 },
        }),
      );
      const blocked = await request(write);
      expect(blocked.statusCode).toBe(422);
      expect(blocked.json().code).toBe('AI_READER_UNREADABLE');
      expect(outbound.mock.calls.length).toBe(attempts + 1);

      // Colour split from a photo of the goods: a suggestion, checked
      // against the bill quantity, never saved.
      outbound.mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  colours: [
                    { colour: 'Green', count: 2 },
                    { colour: 'maroon', count: '3' },
                  ],
                  unsure: false,
                }),
              },
              finish_reason: 'stop',
            },
          ],
          usage: { total_tokens: 90 },
        }),
      );
      const counted = await request({ action: 'colours', data, expected: 6 });
      expect(counted.statusCode).toBe(200);
      expect(counted.json()).toEqual({
        colours: [
          { colour: 'green', count: 2 },
          { colour: 'maroon', count: 3 },
        ],
        total: 5,
        // 5 seen against 6 billed: the trader must check.
        unsure: true,
      });
      expect(String(outbound.mock.calls.at(-1)?.[1]?.body ?? '')).toContain(
        'The bill says 6 pieces',
      );
      storage.mockRestore();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('reserves the final trial attempt once under concurrent provider checks and records its cost', async () => {
    const shop = (await postgres.seedOrganization()).orgId;
    const headers = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    await postgres.addShopMember(shop, actor.id, 'owner');
    const request = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/labels/' + shop,
        headers: { ...headers, 'idempotency-key': randomUUID() },
        payload,
      });
    const fixture = vi
      .spyOn(BedrockRuntimeClient.prototype, 'send')
      .mockResolvedValue({
        usage: { inputTokens: 100, outputTokens: 5 },
        output: {
          message: {
            content: [
              {
                text: JSON.stringify({
                  lines: [
                    { name: 'Ring', quantity: 2, cost: 10000, amount: 20000 },
                  ],
                }),
              },
            ],
          },
        },
      } as never);
    try {
      for (const [key, value] of Object.entries({
        AI_PROVIDER: 'bedrock',
        AWS_REGION: 'ap-south-1',
        LABEL_BEDROCK_PAISE_PER_MILLION: '1000',
        NEWVORA_ORG_ID: (await postgres.seedOrganization()).orgId,
        LABEL_EXTERNAL_AI: 'true',
        LABEL_PROCESSING_APPROVED: 'true',
        AI_ALLOW_CROSS_REGION: 'true',
        LABEL_OPENAI_KEY: 'offline',
        LABEL_OPENAI_MODEL: 'test',
        LABEL_OPENAI_PAISE_PER_MILLION: '1000',
        LABEL_GEMINI_KEY: '',
        LABEL_GROQ_KEY: '',
      }))
        vi.stubEnv(key, value);
      expect(
        (
          await request({
            action: 'settings',
            version: 0,
            config: { consent: true, grants: {}, margin: null, paidLimit: 0 },
          })
        ).statusCode,
      ).toBe(200);
      const context = { orgId: shop, userId: actor.id };
      await db.withTenant(context, async (tx) => {
        await tx.execute(
          sql`insert into ai_call(id,org_id,provider,model,status) select gen_random_uuid(),${shop},'mock','test','failed' from generate_series(1,29)`,
        );
      });
      const responses = await Promise.all([
        request({ action: 'probe' }),
        request({ action: 'probe' }),
      ]);
      expect(responses.map((x) => x.statusCode).sort()).toEqual([200, 429]);
      expect(fixture).toHaveBeenCalledOnce();
      const calls = await db.withTenant(
        context,
        async (tx) =>
          (
            await tx.execute(
              sql`select a.tokens,a.cost_paise,a.status from ai_call a join usage_event u on u.id=a.id where u.cost_paise=a.cost_paise`,
            )
          ).rows,
      );
      expect(calls).toMatchObject([
        { tokens: '105', cost_paise: '1', status: 'ok' },
      ]);
    } finally {
      fixture.mockRestore();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it('isolates staff console, grants, trial and manual payments', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const headers = bearer(identity.sub);
    const actor = accountViewSchema.parse((await bootstrap(headers)).json());
    const list = () =>
      app.inject({ method: 'GET', url: '/v1/me/console', headers });
    const submit = (payload: Record<string, unknown>, key = randomUUID()) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/console',
        headers: { ...headers, 'idempotency-key': key },
        payload,
      });
    expect((await list()).statusCode).toBe(403);
    expect((await submit({ action: 'view', shop })).statusCode).toBe(403);
    await postgres.provisionAdmin(platform.orgId, actor.id);
    expect((await list()).statusCode).toBe(200);
    const key = randomUUID(),
      grant = {
        action: 'grant',
        shop,
        feature: 'website_trade',
        end: new Date(Date.now() + 60000).toISOString(),
        note: 'demo',
      };
    expect((await submit(grant, key)).statusCode).toBe(200);
    expect((await submit(grant, key)).statusCode).toBe(200);
    expect((await submit({ ...grant, note: 'changed' }, key)).statusCode).toBe(
      422,
    );
    expect((await submit({ action: 'view', shop })).json()).toMatchObject({
      view: { features: expect.arrayContaining(['website_trade', 'billing']) },
    });
    const state = dashboard.parse((await list()).json());
    const item = state.shops.find((s) => s.id === shop)?.grants[0];
    if (!item) throw new Error('Missing grant');
    expect(
      (await submit({ action: 'revoke', shop, id: item.id, version: 1 }))
        .statusCode,
    ).toBe(200);
    expect((await submit({ action: 'view', shop })).json()).toMatchObject({
      view: { features: expect.not.arrayContaining(['website_trade']) },
    });
    expect(
      (await submit({ action: 'trial', days: 7, shop, version: 1 })).statusCode,
    ).toBe(200);
    expect(
      (await submit({ action: 'trial', days: 7, shop, version: 1 })).statusCode,
    ).toBe(409);
    expect(
      (
        await submit({
          action: 'lead',
          name: 'Fixture',
          phone: '0000000000',
          area: 'Test',
          notes: '',
          status: 'called',
          followUp: '2027-01-03',
        })
      ).statusCode,
    ).toBe(200);
    expect(dashboard.parse((await list()).json()).leads).toHaveLength(1);
    const manual = {
      action: 'manual',
      shop,
      method: 'bank',
      code: 'combo',
      amount: 944000,
      version: 1,
    };
    expect((await submit({ ...manual, amount: 1 })).statusCode).toBe(409);
    expect((await submit(manual)).statusCode).toBe(200);
    expect((await submit(manual)).statusCode).toBe(409);
    const revise = { action: 'price', code: 'combo', net: 900000, version: 1 };
    const pair = await Promise.all([submit(revise), submit(revise)]);
    expect(pair.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const updated = dashboard.parse((await list()).json());
    expect(updated.prices.find((p) => p.code === 'combo')?.amount).toBe(
      1062000,
    );
    expect(updated.payments[0]?.amount).toBe(944000);

    expect(
      (await submit({ action: 'trial', days: -1, shop, version: 1 }))
        .statusCode,
    ).toBe(400);
    vi.unstubAllEnvs();
  }, 30000);
  it('searches 50,010 items with literal identifiers and isolated tenant results', async () => {
    const shop = await postgres.seedOrganization();
    const other = await postgres.seedOrganization();
    // Ten sizes per style. Keep each insert within the normal query timeout.
    await db.withTenant(shop, async (tx) => {
      await tx.execute(sql`insert into erp_style(id,org_id,code,name,hsn)
       select gen_random_uuid(),${shop.orgId},'CAT'||lpad(n::text,5,'0'),
         case when n=5001 then 'नीला Cotton' else 'Basic Tee' end,'6109'
       from generate_series(1,5001) n`);
      // Bound setup writes to 1,000 SKUs per query on small CI workers.
      // Still exercise the full 50,010-item search with normal timeouts.
      const stylesPerBatch = 100;
      for (let i = 0; i <= 5000; i += stylesPerBatch)
        await tx.execute(sql`insert into erp_item(id,org_id,style_id,size,colour,sku,barcode,mrp,rsp,wsp)
         select gen_random_uuid(),org_id,id,n::text,'Blue',code||'-'||n,'BC%'||code||'-'||n,10000,9000,8000
         from (select * from erp_style order by code limit ${stylesPerBatch} offset ${i}) s cross join generate_series(1,10) n`);
    });
    const run = (who: typeof shop, q: string, page = 0) =>
      db.withTenant(who, async (tx) => {
        const ctx = { tx, org: who.orgId, user: who.userId, role: 'owner' };
        return {
          ...(await lookup(ctx, { action: 'lookup', q })),
          ...(await searchStyles(ctx, { action: 'styles', q, page })),
        };
      });
    const scan = await run(shop, 'bc%cat05001-9');
    expect(scan.items).toMatchObject([{ sku: 'CAT05001-9' }]);
    expect(scan.styles).toMatchObject([{ code: 'CAT05001', items: 10 }]);
    expect((await run(shop, 'cat05001-1')).items).toMatchObject([
      { sku: 'CAT05001-1' },
    ]);
    expect((await run(shop, 'नीला cot')).items).toHaveLength(10);
    expect((await run(shop, '_')).items).toHaveLength(0);
    expect((await run(shop, '%')).styles).toHaveLength(0);
    const page = await run(shop, 'CAT', 1);
    expect(page.items).toHaveLength(20);
    expect(page.styles).toHaveLength(50);
    expect(page.styles[0]).toMatchObject({ code: 'CAT00051', items: 10 });
    expect(page.hasMore).toBe(true);
    expect((await run(shop, 'CAT', 100)).hasMore).toBe(false);
    expect(await run(other, 'BC%CAT05001-9')).toEqual({
      items: [],
      styles: [],
      hasMore: false,
    });
  }, 60000);
  it('ERP foundation: units, sites, numbering, period locks and the item matrix', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const owner = identity,
      headers = bearer(owner.sub);
    const me = accountViewSchema.parse((await bootstrap(headers)).json());
    const shop = (
      await app.inject({
        method: 'POST',
        url: '/v1/me/shop',
        headers,
        payload: {
          name: 'Kapda Chain',
          kind: 'retailer',
          city: 'Mumbai',
          phone: '9876543210',
        },
      })
    ).json().id as string;
    const erp = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: `/v1/me/erp/${shop}`,
        headers,
        payload,
      });
    // ERP is part of the free trial, so a new shop can try it at once.
    expect((await erp({ action: 'view' })).statusCode).toBe(200);

    const admin = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = admin;
    const staff = accountViewSchema.parse(
      (await bootstrap(bearer(admin.sub))).json(),
    );
    await postgres.provisionAdmin(platform.orgId, staff.id);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/me/console',
          headers: { ...bearer(admin.sub), 'idempotency-key': randomUUID() },
          payload: {
            action: 'grant',
            shop,
            feature: 'erp',
            end: new Date(Date.now() + 86400000).toISOString(),
            note: 'erp pilot',
          },
        })
      ).statusCode,
    ).toBe(200);
    identity = owner;

    expect(
      (
        await erp({
          action: 'unit',
          code: 'MH',
          legalName: 'Kapda Chain Pvt Ltd',
          gstin: '27AAPFU0939F1ZW',
        })
      ).json(),
    ).toMatchObject({ code: 'INVALID_GSTIN' });
    const unit = (
      await erp({
        action: 'unit',
        code: 'mh',
        legalName: 'Kapda Chain Pvt Ltd',
        gstin: '27aapfu0939f1zv',
      })
    ).json().id as string;
    expect(
      (
        await erp({
          action: 'unit',
          code: 'MH',
          legalName: 'Copy',
          stateCode: '27',
        })
      ).json(),
    ).toMatchObject({ code: 'DUPLICATE' });
    // A managed store must be in its GSTIN's state; an unmanaged site need not be.
    const wrongState = await erp({
      action: 'site',
      unit,
      code: 'DEL1',
      name: 'Delhi Store',
      kind: 'store_coco',
      stateCode: '07',
    });
    expect(wrongState.json()).toMatchObject({ code: 'SITE_STATE_MISMATCH' });
    expect(
      (
        await erp({
          action: 'site',
          unit,
          code: 'DELSIS',
          name: 'Delhi SIS',
          kind: 'unmanaged',
          stateCode: '07',
        })
      ).statusCode,
    ).toBe(200);
    const store = await erp({
      action: 'site',
      unit,
      code: 'MUM1',
      name: 'Andheri Store',
      kind: 'store_coco',
      stateCode: '27',
      city: 'Mumbai',
      policy: { maxManualDiscountBp: 1000 },
    });
    expect(store.statusCode).toBe(200);

    expect(
      (
        await erp({
          action: 'series',
          unit,
          docType: 'sales_invoice',
          fiscalYear: '2026-27',
          prefix: 'MUM/2627/',
          width: 8,
        })
      ).json(),
    ).toMatchObject({ code: 'DOCUMENT_NUMBER_TOO_LONG' });
    expect(
      (
        await erp({
          action: 'series',
          unit,
          docType: 'sales_invoice',
          fiscalYear: '2026-28',
          prefix: 'S',
          width: 5,
        })
      ).json(),
    ).toMatchObject({ code: 'INVALID_FISCAL_YEAR' });
    expect(
      (
        await erp({
          action: 'series',
          unit,
          docType: 'sales_invoice',
          fiscalYear: '2026-27',
          prefix: 'MUM/2627/',
          width: 5,
          startAt: 99998,
        })
      ).statusCode,
    ).toBe(200);

    // Numbering is per financial year, gap-free inside the document transaction,
    // and refuses to overflow the 16-character GST limit.
    const next = (on: string) =>
      db.withTenant(
        { userId: me.id, orgId: shop },
        async (tx) =>
          (
            await tx.execute<{ n: string }>(
              sql`select erp_next_doc_no(${unit}::uuid,'sales_invoice',${on}::date) n`,
            )
          ).rows[0]?.n,
      );
    expect(await next('2026-12-17')).toBe('MUM/2627/99998');
    await expect(
      db.withTenant({ userId: me.id, orgId: shop }, async (tx) => {
        await tx.execute(
          sql`select erp_next_doc_no(${unit}::uuid,'sales_invoice','2027-01-05'::date)`,
        );
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await next('2027-03-31')).toBe('MUM/2627/99999');
    await expect(next('2027-03-31')).rejects.toThrow();
    await expect(next('2027-04-01')).rejects.toThrow();

    // Period locks: admins and owners close, only the owner reopens.
    expect(
      (
        await erp({
          action: 'lock',
          unit,
          module: 'finance',
          lockedThrough: '2026-11-30',
        })
      ).statusCode,
    ).toBe(200);
    const assertOpen = (on: string) =>
      db.withTenant({ userId: me.id, orgId: shop }, (tx) =>
        tx.execute(
          sql`select erp_assert_period_open(${unit}::uuid,'finance',${on}::date)`,
        ),
      );
    await expect(assertOpen('2026-11-30')).rejects.toThrow();
    await expect(assertOpen('2026-12-01')).resolves.toBeDefined();
    expect(
      (
        await erp({
          action: 'lock',
          unit,
          module: 'finance',
          lockedThrough: '2026-10-31',
        })
      ).statusCode,
    ).toBe(200);

    // Style x size x colour matrix.
    const base = {
      code: 'tee-101',
      name: 'Crew Tee',
      hsn: '6109',
      sizes: ['S', 'M', 'L', 'XL'],
      colours: ['Black', 'Off White', 'Navy'],
      mrp: 99900,
      rsp: 89900,
      wsp: 54000,
    };
    expect(
      (await erp({ action: 'style', style: { ...base, rsp: 109900 } })).json(),
    ).toMatchObject({ code: 'PRICE_ORDER' });
    expect(
      (
        await erp({
          action: 'style',
          style: { ...base, colours: ['Off White', 'off-white'] },
        })
      ).json(),
    ).toMatchObject({ code: 'DUPLICATE_SKU' });
    const created = (await erp({ action: 'style', style: base })).json();
    expect(created.items).toBe(12);
    const listed = (await erp({ action: 'items', style: created.id })).json()
      .items as { sku: string }[];
    expect(listed.map((i) => i.sku)).toContain('TEE-101-XL-OFFWHITE');
    expect(
      (await erp({ action: 'styles', q: 'crew' })).json().styles,
    ).toHaveLength(1);
    const v = (await erp({ action: 'view' })).json();
    expect(v.units).toHaveLength(1);
    expect(v.sites.map((s: { code: string }) => s.code)).toEqual([
      'DELSIS',
      'MUM1',
    ]);
    expect(
      v.sites.find((s: { code: string }) => s.code === 'MUM1').policy,
    ).toMatchObject({ maxManualDiscountBp: 1000, negativeStock: false });
    expect(v.styles).toBe(1);

    // E10: item import from Excel with a dry run first.
    const row = (r: Record<string, string>) => ({
      styleCode: 'POLO-7',
      styleName: 'Pique polo',
      hsn: '6105',
      mrp: '1,499',
      wsp: '900',
      ...r,
    });
    const file = [
      // Existing style: XXL is new, M/Black already exists.
      { styleCode: 'tee-101', size: 'XXL', colour: 'Black', mrp: '999' },
      { styleCode: 'TEE-101', size: 'M', colour: 'Black', mrp: '999' },
      row({ size: 'M', colour: 'Navy', barcode: '8901234500017' }),
      row({ size: 'L', colour: 'Navy', styleName: '', hsn: '' }),
    ];
    const bad = [...file, row({ size: 'XL', colour: 'Navy', rsp: '1600' })];
    const dryBad = (
      await erp({ action: 'importItems', dryRun: true, rows: bad })
    ).json();
    expect(dryBad.committed).toBe(false);
    expect(dryBad.summary).toMatchObject({ rows: 5, errors: 1, existing: 1 });
    expect(dryBad.results[4]).toMatchObject({
      line: 6,
      errors: ['PRICE_ORDER'],
    });
    expect(
      (await erp({ action: 'importItems', dryRun: false, rows: bad })).json(),
    ).toMatchObject({ code: 'IMPORT_HAS_ERRORS' });
    const dry = (
      await erp({ action: 'importItems', dryRun: true, rows: file })
    ).json();
    expect(dry.summary).toEqual({
      rows: 4,
      newStyles: 1,
      newItems: 3,
      existing: 1,
      errors: 0,
      warnings: 0,
    });
    // A dry run writes nothing.
    expect((await erp({ action: 'view' })).json().styles).toBe(1);
    const done = await erp({
      action: 'importItems',
      dryRun: false,
      rows: file,
    });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({
      committed: true,
      summary: { newStyles: 1, newItems: 3 },
    });
    expect((await erp({ action: 'view' })).json().styles).toBe(2);
    expect(
      (await erp({ action: 'items', style: created.id })).json().items,
    ).toHaveLength(13);
    const polo = (await erp({ action: 'styles', q: 'polo' })).json().styles as {
      id: string;
      hsn: string;
      items: number;
    }[];
    expect(polo).toMatchObject([{ hsn: '6105', items: 2 }]);
    const poloItems = (
      await erp({ action: 'items', style: polo[0]?.id ?? '' })
    ).json().items as {
      sku: string;
      barcode: string | null;
      mrp: number;
      rsp: number;
      wsp: number;
    }[];
    expect(poloItems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sku: 'POLO-7-M-NAVY',
          barcode: '8901234500017',
          mrp: 149900,
          rsp: 149900,
          wsp: 90000,
        }),
      ]),
    );
    // Importing the same file again finds everything already there.
    expect(
      (await erp({ action: 'importItems', dryRun: false, rows: file })).json(),
    ).toMatchObject({ code: 'NOTHING_TO_IMPORT' });
    // The barcode now belongs to POLO-7-M-NAVY.
    expect(
      (
        await erp({
          action: 'importItems',
          dryRun: true,
          rows: [row({ size: 'S', colour: 'Red', barcode: '8901234500017' })],
        })
      ).json().results[0].errors,
    ).toEqual(['DUPLICATE_BARCODE']);

    // One item list: the shop's catalogue items (billing and labels) come
    // into the ERP once, linked, and their label codes scan at the counter.
    {
      const catalogue = async (payload: Record<string, unknown>) => {
        const r = await app.inject({
          method: 'POST',
          url: '/v1/me/catalogue/' + shop,
          headers: { ...headers, 'idempotency-key': randomUUID() },
          payload,
        });
        expect(r.statusCode, r.body.slice(0, 160)).toBe(200);
        return r.json();
      };
      const made = (
        sku: string,
        colour: string,
        supplier = 'Studio',
        product?: string,
      ) =>
        catalogue({
          action: 'create',
          ...(product ? { product } : {}),
          sku,
          name: 'Kundan Choker',
          article: 'knd 101',
          supplier,
          pack: 1,
          colour,
          polish: 'Gold',
          size: '',
          details: {
            category: 'Necklace',
            subcategory: '',
            style: '',
            tags: '',
          },
          rate: 29900,
          aliases: [],
        });
      await made('KND101G', 'Gold');
      const choker = (await catalogue({ action: 'view' })).items[0]
        .product as string;
      await made('KND101R', 'Ruby', 'Studio', choker);
      expect((await erp({ action: 'shopLinks' })).json()).toMatchObject({
        linked: 0,
        catalogueOnly: 2,
      });
      // Another supplier's 101 is a different product: it gets its own style.
      await made('OTH101R', 'Ruby', 'Other');
      expect(
        (await erp({ action: 'catalogueImport', dryRun: true })).json(),
      ).toMatchObject({ code: 'DEFAULT_HSN_REQUIRED' });
      const dry = (
        await erp({ action: 'catalogueImport', dryRun: true, hsn: '7117' })
      ).json();
      expect(dry).toMatchObject({
        committed: false,
        waiting: 3,
        summary: { newStyles: 2, newItems: 3, errors: 0 },
      });
      const done = (
        await erp({ action: 'catalogueImport', dryRun: false, hsn: '7117' })
      ).json();
      expect(done).toMatchObject({
        committed: true,
        waiting: 0,
        summary: { newItems: 3, linked: 0, notLinked: 0 },
      });
      expect((await erp({ action: 'shopLinks' })).json()).toMatchObject({
        linked: 3,
        catalogueOnly: 0,
        stockGaps: 0,
        priceGaps: 0,
        differences: [],
      });
      // The label code is the ERP barcode: a shelf label scans at the counter.
      const found = (await erp({ action: 'lookup', q: 'oth101r' })).json()
        .items as { sku: string; style: string; hsn: string; rsp: number }[];
      expect(found).toEqual([
        expect.objectContaining({
          // The catalogue keeps colour and polish together.
          sku: 'KND-101-2-FREE-RUBYGOLD',
          style: 'Kundan Choker',
          hsn: '7117',
          rsp: 29900,
        }),
      ]);
      // Nothing is left to bring in, and a second run adds nothing.
      expect(
        (
          await erp({ action: 'catalogueImport', dryRun: false, hsn: '7117' })
        ).json(),
      ).toMatchObject({ committed: false, waiting: 0 });
      // A new catalogue item is picked up next time, and an ERP item made by
      // hand for the same cell is linked instead of duplicated.
      await made('KND101B', 'Blue', 'Studio', choker);
      const blue = (
        await erp({
          action: 'importItems',
          dryRun: false,
          rows: [
            {
              styleCode: 'KND-101',
              size: 'FREE',
              colour: 'blue / gold',
              mrp: '299',
            },
          ],
        })
      ).json();
      expect(blue).toMatchObject({ committed: true });
      expect(
        (
          await erp({ action: 'catalogueImport', dryRun: false, hsn: '7117' })
        ).json(),
      ).toMatchObject({
        committed: true,
        waiting: 0,
        summary: { newItems: 0, linked: 1 },
      });
      // A manual ERP cell now accepts the previously printed shelf code too.
      expect(
        (await erp({ action: 'lookup', q: 'KND101B' })).json().items,
      ).toEqual([expect.objectContaining({ sku: 'KND-101-FREE-BLUEGOLD' })]);
      // Only the second supplier delivers again. The first supplier already
      // has blue, so a fresh per-batch suffix would cross their stock.
      const other = (await catalogue({ action: 'view' })).items.find(
        (i: { sku: string }) => i.sku === 'OTH101R',
      )?.product;
      expect(other).toBeTruthy();
      await made('OTH101B', 'Blue', 'Other', other);
      await made('THIRD101B', 'Blue', 'Third');
      const check = async (dryRun: boolean) =>
        (await erp({ action: 'catalogueImport', hsn: '7117', dryRun })).json();
      expect(await check(true)).toMatchObject({
        waiting: 2,
        summary: { newItems: 2, newStyles: 1, existing: 0 },
      });
      expect(await check(false)).toMatchObject({
        waiting: 0,
        summary: { newItems: 2, linked: 0 },
      });
      for (const [q, sku] of [
        ['OTH101B', 'KND-101-2-FREE-BLUEGOLD'],
        ['THIRD101B', 'KND-101-3-FREE-BLUEGOLD'],
      ]) {
        expect((await erp({ action: 'lookup', q })).json().items).toEqual([
          expect.objectContaining({ sku }),
        ]);
      }
      expect(await check(false)).toMatchObject({
        committed: false,
        waiting: 0,
      });
    }
    vi.unstubAllEnvs();
  }, 60000);
  it('ERP stock: PO maker-checker, GRC against PO, FIFO transfers, shortages and locks', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const owner = identity,
      headers = bearer(owner.sub);
    const me = accountViewSchema.parse((await bootstrap(headers)).json());
    const shop = (
      await app.inject({
        method: 'POST',
        url: '/v1/me/shop',
        headers,
        payload: {
          name: 'Kapda Chain',
          kind: 'retailer',
          city: 'Mumbai',
          phone: '9876543210',
        },
      })
    ).json().id as string;
    const admin = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = admin;
    const staff = accountViewSchema.parse(
      (await bootstrap(bearer(admin.sub))).json(),
    );
    await postgres.provisionAdmin(platform.orgId, staff.id);
    await app.inject({
      method: 'POST',
      url: '/v1/me/console',
      headers: { ...bearer(admin.sub), 'idempotency-key': randomUUID() },
      payload: {
        action: 'grant',
        shop,
        feature: 'erp',
        end: new Date(Date.now() + 86400000).toISOString(),
        note: 'pilot',
      },
    });
    identity = owner;
    const erp = async (payload: Record<string, unknown>) => {
      const r = await app.inject({
        method: 'POST',
        url: `/v1/me/erp/${shop}`,
        headers,
        payload,
      });
      return { status: r.statusCode, body: r.json() };
    };
    const ok = async (payload: Record<string, unknown>) => {
      const r = await erp(payload);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    };
    const ka = '29AAPFU0939F1Z' + gstinCheckDigit('29AAPFU0939F1Z');
    const mh = (
      await ok({
        action: 'unit',
        code: 'MH',
        legalName: 'Kapda Chain Pvt Ltd',
        gstin: '27AAPFU0939F1ZV',
      })
    ).id;
    const kaUnit = (
      await ok({
        action: 'unit',
        code: 'KA',
        legalName: 'Kapda Chain Pvt Ltd',
        gstin: ka,
      })
    ).id;
    const wh = (
      await ok({
        action: 'site',
        unit: mh,
        code: 'WH1',
        name: 'Bhiwandi WH',
        kind: 'warehouse',
        stateCode: '27',
      })
    ).id;
    const mum = (
      await ok({
        action: 'site',
        unit: mh,
        code: 'MUM1',
        name: 'Andheri',
        kind: 'store_coco',
        stateCode: '27',
      })
    ).id;
    const blr = (
      await ok({
        action: 'site',
        unit: kaUnit,
        code: 'BLR1',
        name: 'Indiranagar',
        kind: 'store_coco',
        stateCode: '29',
      })
    ).id;
    for (const docType of ['po', 'grc', 'transfer_out', 'transfer_in'])
      await ok({
        action: 'series',
        unit: mh,
        docType,
        fiscalYear: '2026-27',
        prefix: docType.slice(0, 2).toUpperCase() + '/',
        width: 5,
      });
    await ok({
      action: 'style',
      style: {
        code: 'TEE',
        name: 'Crew Tee',
        hsn: '6109',
        sizes: ['M', 'L'],
        colours: ['Black'],
        mrp: 99900,
        rsp: 99900,
        wsp: 50000,
      },
    });
    const found = (await ok({ action: 'lookup', q: 'TEE' })).items as {
      id: string;
      sku: string;
    }[];
    // First letters of the style's words find it too: "ct" is Crew Tee.
    expect(
      ((await ok({ action: 'lookup', q: 'ct' })).items as { sku: string }[])
        .map((i) => i.sku)
        .sort(),
    ).toEqual(['TEE-L-BLACK', 'TEE-M-BLACK']);
    const A = found.find((i) => i.sku === 'TEE-M-BLACK')?.id as string,
      B = found.find((i) => i.sku === 'TEE-L-BLACK')?.id as string;
    const vendor = (
      await ok({
        action: 'vendor',
        code: 'V1',
        name: 'Tiruppur Knits',
        stateCode: '33',
        paymentDays: 45,
      })
    ).id;

    const order = await ok({
      action: 'po',
      unit: mh,
      site: wh,
      vendor,
      date: '2026-12-01',
      lines: [
        { item: A, qty: 10000, rate: 10000 },
        { item: B, qty: 5000, rate: 20000 },
      ],
    });
    expect(order.docNo).toBe('PO/00001');
    let pos = (await ok({ action: 'documents', kind: 'po' })).documents as {
      id: string;
      version: number;
      lines: { id: string; item: string }[];
    }[];
    const lineA = pos[0]?.lines.find((l) => l.item === A)?.id,
      lineB = pos[0]?.lines.find((l) => l.item === B)?.id;
    expect(pos[0]?.lines.find((l) => l.item === A)).toMatchObject({
      uom: 'PCS',
      qty: 10000,
      rate: 10000,
      received: 0,
    });
    // Receipt against an unapproved PO is refused; the owner may self-approve.
    expect(
      (
        await erp({
          action: 'grc',
          unit: mh,
          site: wh,
          vendor,
          po: order.id,
          date: '2026-12-03',
          lines: [{ item: A, qty: 1000, poLine: lineA }],
        })
      ).body,
    ).toMatchObject({ code: 'PO_NOT_APPROVED' });
    await ok({ action: 'approve', po: order.id, version: pos[0]?.version });
    const g1 = await ok({
      action: 'grc',
      unit: mh,
      site: wh,
      vendor,
      po: order.id,
      date: '2026-12-03',
      vendorRef: 'TK/881',
      lines: [{ item: A, qty: 6000, poLine: lineA }],
    });
    expect(g1).toMatchObject({ docNo: 'GR/00001', value: 60000 });
    expect(
      (
        await erp({
          action: 'grc',
          unit: mh,
          site: wh,
          vendor,
          po: order.id,
          date: '2026-12-04',
          vendorRef: ' tk/881 ',
          lines: [{ item: A, qty: 1000, poLine: lineA }],
        })
      ).body,
    ).toMatchObject({ code: 'RECEIPT_REFERENCE_USED' });
    // Same delivery recorded through two workflows. Only owners with
    // the purchase feature see possible matches, never a second posting.
    const labels = async (payload: Record<string, unknown>) => {
      const r = await app.inject({
        method: 'POST',
        url: '/v1/me/labels/' + shop,
        headers: { ...headers, 'idempotency-key': randomUUID() },
        payload,
      });
      expect(r.statusCode, r.body.slice(0, 140)).toBe(200);
    };
    await labels({ action: 'rack', code: 'SHELF' });
    await labels({
      action: 'save',
      version: 0,
      counter: 'Main',
      input: {
        supplier: 'TIRUPPUR KNITS',
        bill: 'tk/881',
        date: '2026-12-01',
        rack: 'SHELF',
        tax: 0,
        freight: 0,
        lines: [
          {
            name: 'Tee',
            article: 'TEE',
            colour: 'Black',
            sr: '1',
            quantity: 6,
            unit: 'piece',
            cost: 10000,
            rate: 99900,
          },
        ],
      },
    });
    expect(await ok({ action: 'shopLinks' })).toMatchObject({
      billMatches: 1,
      references: [{ bill: 'tk/881', receipt: 'GR/00001', date: '2026-12-03' }],
    });
    await postgres.addShopMember(shop, staff.id, 'admin');
    identity = admin;
    const limited = await app.inject({
      method: 'POST',
      url: '/v1/me/erp/' + shop,
      headers: bearer(admin.sub),
      payload: { action: 'shopLinks' },
    });
    identity = owner;
    expect(limited.statusCode).toBe(200);
    expect(limited.json()).toMatchObject({
      billMatches: null,
      references: [],
      sharedGstins: null,
    });
    // Bins: shelf locations inside the warehouse.
    const r1 = (
      await ok({ action: 'bin', site: wh, code: 'a-01', zone: 'Rack A' })
    ).id as string;
    const r2 = (await ok({ action: 'bin', site: wh, code: 'A-02' }))
      .id as string;
    expect(
      (await erp({ action: 'bin', site: wh, code: 'A-01' })).body,
    ).toMatchObject({ code: 'DUPLICATE' });
    expect(
      (await erp({ action: 'binMove', site: wh, item: A, to: r1, qty: 7000 }))
        .body,
    ).toMatchObject({ code: 'NOT_ENOUGH_UNBINNED' });
    expect(
      await ok({ action: 'binMove', site: wh, item: A, to: r1, qty: 4000 }),
    ).toMatchObject({ onHand: '6000', binned: '4000' });
    await ok({
      action: 'binMove',
      site: wh,
      item: A,
      from: r1,
      to: r2,
      qty: 1000,
      note: 'Fast seller to front rack',
    });
    expect(
      (await erp({ action: 'binMove', site: wh, item: A, from: r2, qty: 2000 }))
        .body,
    ).toMatchObject({ code: 'BIN_SHORT' });
    expect(
      (await ok({ action: 'binFind', site: wh, item: A })).bins.map(
        (b: { code: string; qty: string }) => [b.code, b.qty],
      ),
    ).toEqual([
      ['A-01', '3000'],
      ['A-02', '1000'],
    ]);
    const held = (await ok({ action: 'binStock', site: wh, q: 'TEE' }))
      .stock as { sku: string; unbinned: string; over: string | null }[];
    expect(held.find((h) => h.sku === 'TEE-M-BLACK')).toMatchObject({
      onHand: '6000',
      binned: '4000',
      unbinned: '2000',
      over: null,
    });
    expect(
      (
        await erp({
          action: 'bin',
          id: r2,
          site: wh,
          code: 'A-02',
          active: false,
        })
      ).body,
    ).toMatchObject({ code: 'BIN_NOT_EMPTY' });
    expect(
      (await erp({ action: 'bin', id: r2, site: wh, code: 'B-02' })).body,
    ).toMatchObject({ code: 'BIN_CODE_FIXED' });
    // Picked out of the bin, back to unbinned, then the bin is switched off.
    await ok({ action: 'binMove', site: wh, item: A, from: r2, qty: 1000 });
    await ok({ action: 'bin', id: r2, site: wh, code: 'A-02', active: false });
    expect(
      (await erp({ action: 'binMove', site: wh, item: A, to: r2, qty: 1000 }))
        .body,
    ).toMatchObject({ code: 'BIN_INACTIVE' });
    expect(
      ((await ok({ action: 'bins', site: wh })).bins as { code: string }[]).map(
        (b) => b.code,
      ),
    ).toEqual(['A-01']);
    // Labels for the receipt go to a label counter's print queue.
    expect(
      (await erp({ action: 'labelPrint', counter: 'Main', grc: g1.id })).body,
    ).toMatchObject({ code: 'LABEL_COUNTER_NOT_FOUND' });
    await db.withTenant({ userId: me.id, orgId: shop }, (tx) =>
      tx.execute(
        sql`insert into counter_printer(id,org_id,counter,profile)values(${randomUUID()},${shop},'Main','{}'::jsonb)`,
      ),
    );
    expect(await ok({ action: 'labelCounters' })).toEqual({
      counters: ['Main'],
    });
    const printed = await ok({
      action: 'labelPrint',
      counter: 'Main',
      grc: g1.id,
    });
    expect(printed).toMatchObject({ counter: 'Main', total: 6, items: 1 });
    expect(
      await ok({
        action: 'labelPrint',
        counter: 'Main',
        lines: [
          { item: A, copies: 2 },
          { item: A, copies: 1 },
        ],
      }),
    ).toMatchObject({ total: 3, items: 1 });
    expect(
      (
        await erp({
          action: 'labelPrint',
          counter: 'Main',
          grc: g1.id,
          lines: [{ item: A, copies: 1 }],
        })
      ).body,
    ).toMatchObject({ code: 'LABELS_GRC_OR_ITEMS' });
    expect(
      (
        await erp({
          action: 'labelPrint',
          counter: 'Main',
          lines: [{ item: randomUUID(), copies: 1 }],
        })
      ).body,
    ).toMatchObject({ code: 'ITEM_NOT_FOUND' });
    const queued = await db.withTenant(
      { userId: me.id, orgId: shop },
      async (tx) =>
        (
          await tx.execute<{
            total: number;
            state: string;
            snapshot: { copies: number; p: { id: string; code: string } }[];
          }>(
            sql`select total,state,snapshot from print_job where id=${printed.id}`,
          )
        ).rows[0],
    );
    expect(queued).toMatchObject({
      total: 6,
      state: 'ready',
      snapshot: [{ copies: 6, p: { id: A } }],
    });
    // The first-day guide sees the company, items, stock and label printer.
    const guide = (await ok({ action: 'setupGuide' })) as {
      steps: { key: string; done: boolean }[];
      total: number;
    };
    expect(guide.total).toBe(8);
    const done = Object.fromEntries(guide.steps.map((s) => [s.key, s.done]));
    expect(done).toMatchObject({
      company: true,
      items: true,
      stock: true,
      labels: true,
      day: false,
    });
    expect(
      (
        await erp({
          action: 'grc',
          unit: mh,
          site: wh,
          vendor,
          po: order.id,
          date: '2026-12-04',
          lines: [{ item: A, qty: 5000, poLine: lineA }],
        })
      ).body,
    ).toMatchObject({ code: 'OVER_RECEIPT' });
    await ok({
      action: 'grc',
      unit: mh,
      site: wh,
      vendor,
      po: order.id,
      date: '2026-12-05',
      vendorRef: 'TK/881',
      splitDelivery: true,
      lines: [
        { item: A, qty: 4000, rate: 11000, poLine: lineA },
        { item: B, qty: 5000, poLine: lineB },
      ],
    });
    pos = (await ok({ action: 'documents', kind: 'po' }))
      .documents as typeof pos;
    expect((pos[0] as unknown as { status: string }).status).toBe('closed');

    // Transfers: same entity only, FIFO-costed, never below zero.
    expect(
      (
        await erp({
          action: 'send',
          unit: mh,
          from: wh,
          to: blr,
          date: '2026-12-06',
          lines: [{ item: A, qty: 1000 }],
        })
      ).body,
    ).toMatchObject({ code: 'INTER_ENTITY_TRANSFER_NEEDS_INVOICE' });
    const t = await ok({
      action: 'send',
      unit: mh,
      from: wh,
      to: mum,
      date: '2026-12-06',
      lines: [{ item: A, qty: 8000 }],
    });
    expect(t).toMatchObject({
      docNo: 'TR/00001',
      value: 82000,
      ewayBillRequired: false,
    });
    expect(
      (
        await erp({
          action: 'send',
          unit: mh,
          from: wh,
          to: mum,
          date: '2026-12-06',
          lines: [{ item: A, qty: 3000 }],
        })
      ).body,
    ).toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    const tr = (
      (await ok({ action: 'documents', kind: 'transfer' })).documents as {
        id: string;
        version: number;
        lines: { id: string }[];
      }[]
    )[0];
    const line = tr?.lines[0]?.id as string;
    expect(
      (
        await erp({
          action: 'receive',
          transfer: t.id,
          version: tr?.version,
          date: '2026-12-07',
          lines: [{ line, qty: 7000 }],
        })
      ).body,
    ).toMatchObject({ code: 'SHORTAGE_REASON_REQUIRED' });
    expect(
      await ok({
        action: 'receive',
        transfer: t.id,
        version: tr?.version,
        date: '2026-12-07',
        lines: [{ line, qty: 7000, reason: '1 piece damaged' }],
      }),
    ).toMatchObject({ docNo: 'TR/00001', shortageValue: 11000 });

    // Two counters racing for the last 5 pieces of B: exactly one wins.
    const race = await Promise.all(
      [1, 2].map(() =>
        erp({
          action: 'send',
          unit: mh,
          from: wh,
          to: mum,
          date: '2026-12-08',
          lines: [{ item: B, qty: 4000 }],
        }),
      ),
    );
    expect(race.map((r) => r.status).sort()).toEqual([200, 422]);
    expect(race.find((r) => r.status === 422)?.body).toMatchObject({
      code: 'INSUFFICIENT_STOCK',
    });

    const stock = (await ok({ action: 'stock' })).stock as {
      site: string;
      sku: string;
      qty: string;
      value: string;
    }[];
    const history = (await ok({ action: 'moves', item: A, site: wh }))
      .moves as { site: string; balance: string; reference: string }[];
    expect(history.every((m) => m.site === wh)).toBe(true);
    expect(history[0]?.balance).toBe('2000');
    const transferHistory = (
      await ok({
        action: 'moves',
        item: A,
        site: wh,
        q: 'tr/00001',
        from: '2026-12-06',
      })
    ).moves;
    expect(transferHistory).toEqual([
      expect.objectContaining({
        site: wh,
        reference: 'TR/00001',
        balance: '2000',
      }),
    ]);
    const at = (site: string, sku: string) =>
      stock.find((r) => r.site === site && r.sku === sku);
    expect(at(wh, 'TEE-M-BLACK')).toMatchObject({
      qty: '2000',
      value: '22000',
    });
    expect(at(mum, 'TEE-M-BLACK')).toMatchObject({
      qty: '7000',
      value: '71000',
    });
    expect(at(wh, 'TEE-L-BLACK')).toMatchObject({
      qty: '1000',
      value: '20000',
    });
    expect(at(mum, 'TEE-L-BLACK')).toBeUndefined(); // still in transit

    await ok({
      action: 'lock',
      unit: mh,
      module: 'inventory',
      lockedThrough: '2026-12-05',
    });
    expect(
      (
        await erp({
          action: 'grc',
          unit: mh,
          site: wh,
          vendor,
          date: '2026-12-05',
          lines: [{ item: B, qty: 1000, rate: 20000 }],
        })
      ).body,
    ).toMatchObject({ code: 'PERIOD_LOCKED' });

    await db.withTenant({ userId: me.id, orgId: shop }, async (tx) => {
      expect(
        (await tx.execute(sql`select * from erp_stock_mismatches()`)).rows,
      ).toEqual([]);
      const events = (
        await tx.execute<{ event: string }>(
          sql`select event from erp_outbox order by created_at`,
        )
      ).rows.map((r) => r.event);
      expect(events).toEqual([
        'grc.posted',
        'grc.posted',
        'transfer.sent',
        'transfer.received',
        'transfer.sent',
      ]);
    });

    // E11: vendor price lists. A style rate, then an SKU rate from a later
    // date; purchase orders take the rate in force on their date.
    const style = (await ok({ action: 'styles', q: 'TEE' })).styles[0].id;
    await ok({
      action: 'vendorPrice',
      vendor,
      target: { style },
      rate: 9500,
      from: '2026-11-01',
    });
    await ok({
      action: 'vendorPrice',
      vendor,
      target: { item: A },
      rate: 9000,
      from: '2026-12-10',
    });
    // One rate per target and date: a change takes a new date.
    expect(
      (
        await erp({
          action: 'vendorPrice',
          vendor,
          target: { item: A },
          rate: 8800,
          from: '2026-12-10',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await ok({
          action: 'purchaseRates',
          vendor,
          date: '2026-12-09',
          items: [A, B],
        })
      ).rates,
    ).toEqual([
      {
        item: A,
        list: expect.objectContaining({ rate: 9500, basis: 'style' }),
      },
      {
        item: B,
        list: expect.objectContaining({ rate: 9500, basis: 'style' }),
      },
    ]);
    const listed = await ok({
      action: 'po',
      unit: mh,
      site: wh,
      vendor,
      date: '2026-12-12',
      lines: [
        { item: A, qty: 2000 },
        { item: B, qty: 1000, rate: 9900 },
      ],
    });
    const po2 = (
      (await ok({ action: 'documents', kind: 'po' })).documents as {
        id: string;
        lines: { item: string; rate: number; listRate: number | null }[];
      }[]
    ).find((p) => p.id === listed.id);
    expect(po2?.lines).toEqual([
      expect.objectContaining({ item: A, rate: 9000, listRate: 9000 }),
      expect.objectContaining({ item: B, rate: 9900, listRate: 9500 }),
    ]);
    const other = (
      await ok({
        action: 'vendor',
        code: 'V2',
        name: 'Surat Prints',
        stateCode: '24',
      })
    ).id;
    expect(
      (
        await erp({
          action: 'po',
          unit: mh,
          site: wh,
          vendor: other,
          date: '2026-12-12',
          lines: [{ item: A, qty: 1000 }],
        })
      ).body,
    ).toMatchObject({ code: 'RATE_REQUIRED' });
    const prices = (await ok({ action: 'vendorPrices', vendor })).prices;
    expect(prices).toEqual([
      expect.objectContaining({ code: 'TEE', basis: 'style', rate: 9500 }),
      expect.objectContaining({
        code: 'TEE-M-BLACK',
        basis: 'item',
        rate: 9000,
        from: '2026-12-10',
      }),
    ]);

    // Alternate-item receipt: the vendor sends large tees for the medium
    // ones ordered. Received against the medium line, at its rate.
    await ok({
      action: 'style',
      style: {
        code: 'CAP',
        name: 'Cap',
        hsn: '6505',
        sizes: ['FREE'],
        colours: ['Red'],
        mrp: 49900,
        rsp: 49900,
        wsp: 25000,
      },
    });
    const cap = (
      (await ok({ action: 'lookup', q: 'CAP' })).items as { id: string }[]
    )[0]?.id as string;
    expect(
      (
        (await ok({ action: 'alternates', item: A })).items as { sku: string }[]
      ).map((i) => i.sku),
    ).toEqual(['TEE-L-BLACK', 'TEE-M-BLACK']);
    const open = (
      (await ok({ action: 'documents', kind: 'po' })).documents as {
        id: string;
        version: number;
        lines: { id: string; item: string }[];
      }[]
    ).find((p) => p.id === listed.id);
    await ok({ action: 'approve', po: listed.id, version: open?.version });
    const mLine = open?.lines.find((l) => l.item === A)?.id;
    const receive = (item: string, alternate?: boolean) =>
      erp({
        action: 'grc',
        unit: mh,
        site: wh,
        vendor,
        po: listed.id,
        date: '2026-12-13',
        lines: [
          {
            item,
            qty: 2000,
            poLine: mLine,
            ...(alternate ? { alternate } : {}),
          },
        ],
      });
    expect((await receive(B)).body).toMatchObject({ code: 'PO_LINE_MISMATCH' });
    expect((await receive(cap, true)).body).toMatchObject({
      code: 'ALTERNATE_NOT_SAME_STYLE',
    });
    const alt = await receive(B, true);
    expect(alt.body).toMatchObject({ value: 18000 });
    const after = (
      (await ok({ action: 'documents', kind: 'po' })).documents as {
        id: string;
        lines: { item: string; received: number }[];
      }[]
    ).find((p) => p.id === listed.id);
    expect(after?.lines.find((l) => l.item === A)?.received).toBe(2000);
    vi.unstubAllEnvs();
  }, 90000);
  it('ERP finance: backfilled stock journals, vendor bills, payments, journals, locks and a balanced ledger', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const owner = identity,
      headers = bearer(owner.sub);
    const me = accountViewSchema.parse((await bootstrap(headers)).json());
    const shop = (
      await app.inject({
        method: 'POST',
        url: '/v1/me/shop',
        headers,
        payload: {
          name: 'Kapda Chain',
          kind: 'retailer',
          city: 'Mumbai',
          phone: '9876543210',
        },
      })
    ).json().id as string;
    const admin = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = admin;
    const staff = accountViewSchema.parse(
      (await bootstrap(bearer(admin.sub))).json(),
    );
    await postgres.provisionAdmin(platform.orgId, staff.id);
    await app.inject({
      method: 'POST',
      url: '/v1/me/console',
      headers: { ...bearer(admin.sub), 'idempotency-key': randomUUID() },
      payload: {
        action: 'grant',
        shop,
        feature: 'erp',
        end: new Date(Date.now() + 86400000).toISOString(),
        note: 'pilot',
      },
    });
    identity = owner;
    const erp = async (payload: Record<string, unknown>) => {
      const r = await app.inject({
        method: 'POST',
        url: `/v1/me/erp/${shop}`,
        headers,
        payload,
      });
      return { status: r.statusCode, body: r.json() };
    };
    const ok = async (payload: Record<string, unknown>) => {
      const r = await erp(payload);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    };
    const unit = (
      await ok({
        action: 'unit',
        code: 'MH',
        legalName: 'Kapda Chain Pvt Ltd',
        gstin: '27AAPFU0939F1ZV',
      })
    ).id;
    const wh = (
      await ok({
        action: 'site',
        unit,
        code: 'WH1',
        name: 'Bhiwandi',
        kind: 'warehouse',
        stateCode: '27',
      })
    ).id;
    const mum = (
      await ok({
        action: 'site',
        unit,
        code: 'MUM1',
        name: 'Andheri',
        kind: 'store_coco',
        stateCode: '27',
      })
    ).id;
    for (const docType of [
      'grc',
      'transfer_out',
      'transfer_in',
      'purchase_invoice',
      'payment',
      'journal',
      'debit_note',
    ])
      await ok({
        action: 'series',
        unit,
        docType,
        fiscalYear: '2026-27',
        prefix: docType.slice(0, 2).toUpperCase() + '/',
        width: 5,
      });
    await ok({
      action: 'style',
      style: {
        code: 'TEE',
        name: 'Crew Tee',
        hsn: '6109',
        sizes: ['M'],
        colours: ['Black'],
        mrp: 99900,
        rsp: 99900,
        wsp: 50000,
      },
    });
    const item = (
      (await ok({ action: 'lookup', q: 'TEE' })).items as { id: string }[]
    )[0]?.id;
    const tn = '33AAPFU0939F1Z' + gstinCheckDigit('33AAPFU0939F1Z');
    const knits = (
      await ok({
        action: 'vendor',
        code: 'TK',
        name: 'Tiruppur Knits',
        gstin: tn,
        paymentDays: 30,
      })
    ).id;
    const local = (
      await ok({
        action: 'vendor',
        code: 'LT',
        name: 'Local Tailor',
        stateCode: '27',
      })
    ).id;

    // Stock documents posted before finance is switched on...
    const g1 = await ok({
      action: 'grc',
      unit,
      site: wh,
      vendor: knits,
      date: '2026-12-02',
      lines: [{ item, qty: 10000, rate: 30000 }],
    });
    const t = await ok({
      action: 'send',
      unit,
      from: wh,
      to: mum,
      date: '2026-12-03',
      lines: [{ item, qty: 4000 }],
    });
    expect((await erp({ action: 'trial' })).body).toMatchObject({
      code: 'FINANCE_NOT_SET_UP',
    });
    // ...are posted in order when it is.
    expect(await ok({ action: 'financeSetup' })).toEqual({
      accounts: 31,
      posted: 2,
    });
    expect(await ok({ action: 'financeSetup' })).toEqual({
      accounts: 31,
      posted: 0,
    });
    const tr = (
      (await ok({ action: 'documents', kind: 'transfer' })).documents as {
        version: number;
        lines: { id: string }[];
      }[]
    )[0];
    await ok({
      action: 'receive',
      transfer: t.id,
      version: tr?.version,
      date: '2026-12-04',
      lines: [{ line: tr?.lines[0]?.id, qty: 3000, reason: 'One torn' }],
    });

    // Vendor bill: rate ₹310 against ₹300 received, inter-state IGST 5%, TDS 194Q 0.1%.
    const lines =
      (
        (await ok({ action: 'uninvoiced', vendor: knits })).grcs as {
          lines: { id: string }[];
        }[]
      )[0]?.lines ?? [];
    const bill = {
      action: 'invoice',
      unit,
      vendor: knits,
      grcs: [g1.id],
      vendorInvoiceNo: 'TK/2026/0042',
      vendorInvoiceDate: '2026-12-05',
      date: '2026-12-06',
      lines: [{ grcLine: lines[0]?.id, rate: 31000 }],
      tdsBp: 10,
      tdsSection: '194Q',
    };
    expect(await ok(bill)).toMatchObject({
      taxable: 310000,
      cgst: 0,
      sgst: 0,
      igst: 15500,
      tds: 310,
      payable: 325190,
      variance: 10000,
      due: '2027-01-04',
    });
    expect(
      (await erp({ ...bill, vendorInvoiceNo: 'tk-2026-42' })).body,
    ).toMatchObject({ code: 'VENDOR_BILL_ALREADY_BOOKED' });

    // E12: the TDS return for the quarter (Form 26Q data).
    expect(
      (await erp({ action: 'tds', unit, quarter: '2026-27 Q9' })).status,
    ).toBe(400);
    expect(
      (await erp({ action: 'tds', unit, quarter: '2026-28 Q1' })).body,
    ).toMatchObject({ code: 'INVALID_QUARTER' });
    expect(
      await ok({ action: 'tds', unit, quarter: '2026-27 Q3' }),
    ).toMatchObject({
      period: { from: '2026-10-01', to: '2026-12-31', returnDue: '2027-01-31' },
      rows: [
        {
          kind: 'bill',
          date: '2026-12-06',
          vendor: 'TK',
          pan: 'AAPFU0939F',
          section: '194Q',
          amount: 310000,
          tds: 310,
          rateBp: 10,
          notes: [],
        },
      ],
      months: [
        {
          month: '2026-12',
          section: '194Q',
          deducted: 310,
          depositDue: '2027-01-07',
        },
      ],
      total: 310,
      flagged: 0,
      payableAtEnd: 310,
    });

    // An unregistered supplier cannot charge GST.
    const g2 = await ok({
      action: 'grc',
      unit,
      site: wh,
      vendor: local,
      date: '2026-12-06',
      lines: [{ item, qty: 2000, rate: 100000 }],
    });
    const l2 = (
      (await ok({ action: 'uninvoiced', vendor: local })).grcs as {
        lines: { id: string }[];
      }[]
    )[0]?.lines[0]?.id;
    expect(
      (
        await erp({
          action: 'invoice',
          unit,
          vendor: local,
          grcs: [g2.id],
          vendorInvoiceNo: '17',
          vendorInvoiceDate: '2026-12-06',
          date: '2026-12-06',
          lines: [{ grcLine: l2, taxBp: 500 }],
        })
      ).body,
    ).toMatchObject({ code: 'UNREGISTERED_VENDOR_CANNOT_CHARGE_GST' });
    expect(
      await ok({
        action: 'invoice',
        unit,
        vendor: local,
        grcs: [g2.id],
        vendorInvoiceNo: '17',
        vendorInvoiceDate: '2026-12-06',
        date: '2026-12-06',
      }),
    ).toMatchObject({ taxable: 200000, igst: 0, cgst: 0, payable: 200000 });

    const accounts = (await ok({ action: 'view' })).accounts as {
      id: string;
      systemKey: string | null;
    }[];
    const acc = (k: string) =>
      accounts.find((a) => a.systemKey === k)?.id as string;
    await ok({
      action: 'payment',
      unit,
      vendor: knits,
      account: acc('BANK'),
      date: '2026-12-10',
      amount: 200000,
      mode: 'neft',
      reference: 'UTR123',
    });
    expect(
      (
        await erp({
          action: 'payment',
          unit,
          vendor: knits,
          account: acc('INVENTORY'),
          date: '2026-12-10',
          amount: 1,
          mode: 'neft',
        })
      ).body,
    ).toMatchObject({ code: 'NOT_A_CASH_OR_BANK_ACCOUNT' });
    const ledger = (await ok({ action: 'ledger', vendor: knits })).lines as {
      balance: string;
    }[];
    expect(ledger.at(-1)?.balance).toBe('-125190');

    // Manual journals: balanced, never on sub-ledger accounts, reversible once.
    const capital = await ok({
      action: 'journal',
      unit,
      date: '2026-12-01',
      narration: 'Capital introduced',
      lines: [
        { account: acc('BANK'), debit: 1000000, credit: 0 },
        { account: acc('CAPITAL'), debit: 0, credit: 1000000 },
      ],
    });
    expect(
      (
        await erp({
          action: 'journal',
          unit,
          date: '2026-12-01',
          narration: 'Bad',
          lines: [
            { account: acc('BANK'), debit: 100, credit: 0 },
            { account: acc('CAPITAL'), debit: 0, credit: 90 },
          ],
        })
      ).body,
    ).toMatchObject({ code: 'JOURNAL_NOT_BALANCED' });
    expect(
      (
        await erp({
          action: 'journal',
          unit,
          date: '2026-12-01',
          narration: 'Sneaky',
          lines: [
            { account: acc('INVENTORY'), debit: 100, credit: 0 },
            { account: acc('CAPITAL'), debit: 0, credit: 100 },
          ],
        })
      ).body,
    ).toMatchObject({ code: 'SYSTEM_ACCOUNT_LOCKED' });
    await ok({
      action: 'reverse',
      journal: capital.id,
      date: '2026-12-02',
      narration: 'Entered twice',
    });
    expect(
      (
        await erp({
          action: 'reverse',
          journal: capital.id,
          date: '2026-12-02',
          narration: 'Again',
        })
      ).body,
    ).toMatchObject({ code: 'ALREADY_REVERSED' });

    // A closed finance period blocks the stock document too: nothing half-posted.
    await ok({
      action: 'lock',
      unit,
      module: 'finance',
      lockedThrough: '2026-12-06',
    });
    expect(
      (
        await erp({
          action: 'grc',
          unit,
          site: wh,
          vendor: knits,
          date: '2026-12-06',
          lines: [{ item, qty: 1000, rate: 30000 }],
        })
      ).body,
    ).toMatchObject({ code: 'FINANCE_PERIOD_LOCKED' });

    const tb = await ok({ action: 'trial', unit });
    expect(tb.debit).toBe(tb.credit);
    const bal = (k: string) => {
      const a = (
        tb.accounts as { id: string; debit: string; credit: string }[]
      ).find((r) => r.id === acc(k));
      return Number(a?.debit) - Number(a?.credit);
    };
    expect(bal('INVENTORY')).toBe(300000 - 30000 + 200000); // 10 received, 1 torn, plus the tailor's 2
    expect(bal('GOODS_IN_TRANSIT')).toBe(0);
    expect(bal('GRNI')).toBe(0);
    expect(bal('STOCK_SHORTAGE')).toBe(30000);
    expect(bal('PURCHASE_PRICE_VARIANCE')).toBe(10000);
    expect(bal('GST_IN_IGST')).toBe(15500);
    expect(bal('BANK')).toBe(-200000);
    expect(tb.profit).toBe(-40000);

    await db.withTenant({ userId: me.id, orgId: shop }, async (tx) => {
      expect(
        (await tx.execute(sql`select * from erp_inventory_gap()`)).rows,
      ).toEqual([]);
      expect(
        (await tx.execute(sql`select * from erp_stock_mismatches()`)).rows,
      ).toEqual([]);
      expect(
        (
          await tx.execute(
            sql`select count(*)::int n from erp_outbox where processed_at is null`,
          )
        ).rows[0],
      ).toEqual({ n: 0 });
    });
    // The ledger cannot be edited, and the database refuses unbalanced entries.
    await expect(
      db.withTenant({ userId: me.id, orgId: shop }, (tx) =>
        tx.execute(sql`update erp_journal_line set debit=debit+1`),
      ),
    ).rejects.toThrow();
    await expect(
      db.withTenant({ userId: me.id, orgId: shop }, async (tx) => {
        const j = randomUUID();
        await tx.execute(
          sql`insert into erp_journal(id,org_id,ou_id,on_date,source_type,reference)values(${j},${shop},${unit},'2026-12-20','manual','X')`,
        );
        await tx.execute(
          sql`insert into erp_journal_line(id,org_id,journal_id,line_no,account_id,debit,credit)values(${randomUUID()},${shop},${j},1,${acc('BANK')},5,0)`,
        );
      }),
    ).rejects.toThrow();

    const refused = async (payload: Record<string, unknown>, code: string) =>
      expect((await erp(payload)).body).toMatchObject({ code });
    // Goods back to the vendor: debit note at billed value, stock out at FIFO.
    const pinv = await db.withTenant(
      { userId: me.id, orgId: shop },
      async (tx) =>
        String(
          (
            await tx.execute(
              sql`select id from erp_purchase_invoice where vendor_invoice_no='TK/2026/0042'`,
            )
          ).rows[0]?.id,
        ),
    );
    const bl = (await ok({ action: 'billLines', invoice: pinv })).lines as {
      id: string;
      qty: string;
    }[];
    expect(bl).toHaveLength(1);
    await refused(
      {
        action: 'purchaseReturn',
        invoice: pinv,
        date: '2026-12-15',
        reason: 'Too many',
        lines: [{ line: bl[0]?.id, qty: 11000 }],
      },
      'RETURN_EXCEEDS_SOLD',
    );
    const dn = await ok({
      action: 'purchaseReturn',
      invoice: pinv,
      date: '2026-12-15',
      reason: 'Stitching defect',
      lines: [{ line: bl[0]?.id, qty: 2000 }],
    });
    expect(dn).toMatchObject({ total: 65100, tds: 62 });
    const after = (await ok({ action: 'ledger', vendor: knits })).lines as {
      balance: string;
    }[];
    expect(Number(after.at(-1)?.balance)).toBe(-125190 + 65100 - 62);

    // Bank statement: import once, auto-match, book the charges, reconcile.
    const statement = {
      action: 'bankImport',
      account: acc('BANK'),
      lines: [
        {
          date: '2026-12-01',
          description: 'Capital from owner',
          amount: 1000000,
        },
        {
          date: '2026-12-11',
          description: 'NEFT Tiruppur Knits',
          reference: 'UTR123',
          amount: -200000,
        },
        { date: '2026-12-31', description: 'Account charges', amount: -250 },
      ],
    };
    expect(await ok(statement)).toEqual({ added: 3, skipped: 0 });
    expect(await ok(statement)).toEqual({ added: 0, skipped: 3 });
    expect(await ok({ action: 'bankAutoMatch', account: acc('BANK') })).toEqual(
      { matched: 2, left: 1 },
    );
    const open = (
      await ok({ action: 'brs', account: acc('BANK'), asOf: '2026-12-31' })
    ).notInBooks as { id: string }[];
    await refused(
      {
        action: 'bankBook',
        bankLine: open[0]?.id,
        unit,
        against: acc('INVENTORY'),
      },
      'SYSTEM_ACCOUNT_LOCKED',
    );
    await ok({
      action: 'bankBook',
      bankLine: open[0]?.id,
      unit,
      against: acc('ROUND_OFF'),
    });
    const rec = await ok({
      action: 'brs',
      account: acc('BANK'),
      asOf: '2026-12-31',
    });
    expect(rec.notInBooks).toEqual([]);
    expect(rec.bankBalance).toBe(1000000 - 200000 - 250);

    // Year-end close: profit moves to retained earnings and the year locks.
    const before = (await ok({ action: 'trial', unit })).profit as number;
    expect(
      await ok({ action: 'yearClose', unit, fiscalYear: '2026-27' }),
    ).toEqual({ profit: before, lockedThrough: '2027-03-31' });
    await refused(
      { action: 'yearClose', unit, fiscalYear: '2026-27' },
      'YEAR_ALREADY_CLOSED',
    );
    const closed = await ok({ action: 'trial', unit });
    expect(closed.profit).toBe(0);
    expect(closed.debit).toBe(closed.credit);
    await refused(
      {
        action: 'journal',
        unit,
        date: '2027-01-02',
        narration: 'Late',
        lines: [
          { account: acc('BANK'), debit: 1, credit: 0 },
          { account: acc('CAPITAL'), debit: 0, credit: 1 },
        ],
      },
      'FINANCE_PERIOD_LOCKED',
    );

    // E13: opening stock from Excel, credited to the opening balance account.
    const tees = (await ok({ action: 'lookup', q: 'TEE' })).items as {
      id: string;
      sku: string;
    }[];
    const sku = tees[0]?.sku as string;
    const openStock = (
      rows: Record<string, string>[],
      dryRun: boolean,
      date = '2027-04-01',
    ) => erp({ action: 'openingStock', dryRun, unit, site: wh, date, rows });
    const bad = (
      await openStock(
        [
          { sku: sku.toLowerCase(), qty: '10', rate: '250' },
          { sku: 'NOPE', qty: '1', rate: '1' },
        ],
        true,
      )
    ).body;
    expect(bad.summary).toMatchObject({ rows: 2, ok: 1, errors: 1 });
    expect(bad.results[1].errors).toEqual(['UNKNOWN_SKU']);
    expect(
      (
        await openStock(
          [
            { sku, qty: '1', rate: '1' },
            { sku: 'NOPE', qty: '1', rate: '1' },
          ],
          false,
        )
      ).body,
    ).toMatchObject({ code: 'IMPORT_HAS_ERRORS' });
    // The closed year stays closed for stock too.
    expect(
      (await openStock([{ sku, qty: '10', rate: '250' }], false, '2027-03-31'))
        .body,
    ).toMatchObject({ code: 'PERIOD_LOCKED' });
    expect(
      await ok({
        action: 'openingStock',
        dryRun: false,
        unit,
        site: wh,
        date: '2027-04-01',
        rows: [{ sku, qty: '10', rate: '250' }],
      }),
    ).toMatchObject({
      committed: true,
      summary: { value: 250000, qty: 10000 },
    });
    expect(
      (await openStock([{ sku, qty: '1', rate: '1' }], true)).body.results[0]
        .errors,
    ).toEqual(['ALREADY_OPENED']);
    expect((await ok({ action: 'openings' })).openings).toMatchObject([
      { date: '2027-04-01', lines: 1, value: '250000' },
    ]);
    const openingLedger = (
      await ok({ action: 'ledger', account: acc('OPENING_BALANCE') })
    ).lines as { credit: string; debit: string }[];
    expect(openingLedger).toMatchObject([{ credit: '250000', debit: '0' }]);

    // Step C: ERP items on the website, with ERP stock in whole pieces.
    const plan = await ok({ action: 'websitePublish', dryRun: true });
    expect(plan).toMatchObject({ linked: 0, available: true });
    expect(plan.ready).toBeGreaterThan(0);
    const put = await ok({ action: 'websitePublish', dryRun: false });
    expect(put.published).toBe(plan.ready);
    expect(put.left).toBe(0);
    expect((await ok({ action: 'websitePublish', dryRun: true })).linked).toBe(
      plan.ready,
    );
    expect(await ok({ action: 'shopLinks' })).toMatchObject({
      linked: plan.ready,
      stockGaps: 0,
    });
    const mirror = () =>
      db.withTenant(
        { orgId: shop, userId: me.id },
        async (tx) =>
          (
            await tx.execute<{ sku: string; site: number; erp: number }>(
              sql`select v.sku,coalesce(s.pieces,0)::int site,
              floor(coalesce((select sum(qty_left) from erp_stock_layer l where l.item_id=i.id),0)/1000)::int erp
              from erp_item i join variant v on v.id=i.variant_id
              left join stock s on s.variant_id=v.id and s.rack_id=(select id from rack where code='ERP')
              order by v.sku`,
            )
          ).rows,
      );
    const listed = await mirror();
    expect(listed.length).toBe(plan.ready);
    for (const r of listed) expect(r.site).toBe(r.erp);
    expect(listed.find((r) => r.sku === sku)?.site).toBeGreaterThanOrEqual(10);
    // Every website piece is in the catalogue ledger.
    expect(
      await db.withTenant(
        { orgId: shop, userId: me.id },
        async (tx) =>
          (await tx.execute(sql`select * from stock_integrity`)).rows,
      ),
    ).toEqual([]);

    // E14: a shop-in-shop counter in a department store that keeps 25%.
    const counter = (
      await ok({
        action: 'site',
        unit,
        code: 'SIS1',
        name: 'Phoenix counter',
        kind: 'shop_in_shop',
        stateCode: '27',
      })
    ).id;
    const store = (
      await ok({
        action: 'customer',
        code: 'PHX',
        name: 'Phoenix Stores',
        stateCode: '27',
      })
    ).id;
    await ok({
      action: 'series',
      unit,
      docType: 'sales_invoice',
      fiscalYear: '2027-28',
      prefix: 'SI/',
      width: 5,
    });
    await ok({
      action: 'openingStock',
      dryRun: false,
      unit,
      site: counter,
      date: '2027-04-01',
      rows: [{ sku, qty: '5', rate: '250' }],
    });
    const report = (
      rows: Record<string, string>[],
      dryRun: boolean,
      reportRef = 'PHX-APR-1',
      from = '2027-04-01',
    ) =>
      erp({
        action: 'sisSale',
        dryRun,
        site: counter,
        reportRef,
        from,
        to: '2027-04-15',
        rows,
      });
    expect(
      (await report([{ sku, qty: '2', value: '1798' }], true)).body,
    ).toMatchObject({ code: 'SIS_TERMS_MISSING' });
    expect(
      (
        await erp({
          action: 'sisTerm',
          site: wh,
          customer: store,
          marginBp: 2500,
          from: '2027-04-01',
        })
      ).body,
    ).toMatchObject({ code: 'NOT_A_SIS_COUNTER' });
    await ok({
      action: 'sisTerm',
      site: counter,
      customer: store,
      marginBp: 2500,
      from: '2027-04-01',
    });
    expect((await ok({ action: 'sisTerms' })).terms).toMatchObject([
      { siteCode: 'SIS1', customerName: 'Phoenix Stores', marginBp: 2500 },
    ]);
    const sisCheck = (
      await report(
        [
          { sku, qty: '2', value: '1798' },
          { sku: 'NOPE', qty: '1', value: '1' },
        ],
        true,
      )
    ).body;
    expect(sisCheck.summary).toMatchObject({
      rows: 2,
      ok: 1,
      errors: 1,
      saleValue: 179800,
      margin: 44950,
    });
    expect(sisCheck.results[1].errors).toEqual(['UNKNOWN_SKU']);
    expect(
      (await report([{ sku, qty: '6', value: '5000' }], true)).body.results[0]
        .errors,
    ).toEqual(['NOT_ENOUGH_STOCK']);
    // ₹1,798 sold less 25% = ₹1,348.50 billed with 5% GST inside, rounded.
    expect(
      (await report([{ sku, qty: '2', value: '1798' }], false)).body,
    ).toMatchObject({
      committed: true,
      cost: 50000,
      invoice: { total: 134900 },
    });
    expect(
      (await report([{ sku, qty: '1', value: '999' }], false)).body,
    ).toMatchObject({ code: 'REPORT_ALREADY_ENTERED' });
    expect(
      (
        await report(
          [{ sku, qty: '1', value: '999' }],
          false,
          'PHX-APR-2',
          '2027-04-10',
        )
      ).body,
    ).toMatchObject({ code: 'PERIOD_ALREADY_REPORTED' });
    expect((await ok({ action: 'sisSales' })).sales).toMatchObject([
      {
        reportRef: 'PHX-APR-1',
        site: 'SIS1',
        qty: '2000',
        saleValue: '179800',
        margin: '44950',
        cost: '50000',
        invoiceTotal: '134900',
      },
    ]);
    // The store sends one piece back: a credit note puts it on the counter.
    await ok({
      action: 'series',
      unit,
      docType: 'sales_return',
      fiscalYear: '2027-28',
      prefix: 'CN/',
      width: 5,
    });
    const sisInvoice = (
      (await ok({ action: 'salesDocs', kind: 'invoice', customer: store }))
        .documents as { id: string; lines: { id: string }[] }[]
    )[0];
    await ok({
      action: 'salesReturn',
      invoice: sisInvoice?.id,
      date: '2027-04-20',
      reason: 'Shopper returned it',
      lines: [{ line: sisInvoice?.lines[0]?.id, qty: 1000 }],
    });
    expect(
      (await ok({ action: 'stock', site: counter, q: '' })).stock,
    ).toMatchObject([{ qty: '4000' }]);
    expect(
      (
        await ok({
          action: 'report',
          kind: 'sales',
          by: 'store',
          site: counter,
          from: '2027-04-01',
        })
      ).rows,
    ).toMatchObject([{ key: 'SIS1', qty: 1, cost: 25000 }]);

    // E15: a franchise store's report is kept for sell-through only.
    const franchisee = (
      await ok({
        action: 'site',
        unit,
        code: 'FR1',
        name: 'Nashik franchise',
        kind: 'unmanaged',
        stateCode: '27',
      })
    ).id;
    const franchiseReport = (
      site: string,
      reportRef: string,
      dryRun: boolean,
      from = '2027-04-01',
    ) =>
      erp({
        action: 'franchiseSale',
        dryRun,
        site,
        reportRef,
        from,
        to: '2027-04-30',
        rows: [{ sku, qty: '3', value: '2500' }],
      });
    expect((await franchiseReport(counter, 'FR-APR', true)).body).toMatchObject(
      { code: 'NOT_A_FRANCHISE_STORE' },
    );
    expect(
      (await franchiseReport(franchisee, 'FR-APR', true)).body,
    ).toMatchObject({
      committed: false,
      summary: { ok: 1, errors: 0, qty: 3000, saleValue: 250000 },
    });
    const stockBefore = (await ok({ action: 'stock', q: '' })).stock;
    expect(
      (await franchiseReport(franchisee, 'FR-APR', false)).body,
    ).toMatchObject({ committed: true });
    expect(
      (await franchiseReport(franchisee, 'FR-APR', false)).body,
    ).toMatchObject({ code: 'REPORT_ALREADY_ENTERED' });
    expect(
      (await franchiseReport(franchisee, 'FR-APR-B', false, '2027-04-30')).body,
    ).toMatchObject({ code: 'PERIOD_ALREADY_REPORTED' });
    // No stock moves and nothing is posted.
    expect((await ok({ action: 'stock', q: '' })).stock).toEqual(stockBefore);
    expect((await ok({ action: 'franchiseSales' })).sales).toMatchObject([
      { reportRef: 'FR-APR', site: 'FR1', qty: '3000', saleValue: '250000' },
    ]);
    expect(
      (
        await ok({
          action: 'report',
          kind: 'franchise',
          by: 'store',
          from: '2027-04-01',
        })
      ).rows,
    ).toEqual([{ key: 'FR1', qty: 3, value: 250000 }]);
    // The sell-through export must include every group, even after 1,000 days.
    await db.withTenant({ userId: me.id, orgId: shop }, async (tx) => {
      await tx.execute(sql`with history as (
        insert into erp_franchise_sale(id,org_id,site_id,report_ref,period_from,period_to,qty,sale_value)
        select gen_random_uuid(),${shop},${franchisee},'FR-'||n,date '2027-04-30'+n,date '2027-04-30'+n,1000,100
        from generate_series(1,1000) n returning id
      ) insert into erp_franchise_sale_line(id,org_id,sale_id,line_no,item_id,qty,sale_value)
        select gen_random_uuid(),${shop},id,1,${tees[0]?.id},1000,100 from history`);
    });
    const history = await ok({
      action: 'report',
      kind: 'franchise',
      site: franchisee,
      by: 'day',
    });
    expect(history.rows).toHaveLength(1001);
    expect(history.total).toEqual({ qty: 1003, value: 350000 });

    // E16: a stock count at the warehouse. Two tees are missing and one tee of
    // another size turns up that the books never had.
    const held = (await ok({ action: 'stock', site: wh, q: sku })).stock as {
      sku: string;
      qty: string;
      value: string;
    }[];
    const bookQty = Number(held.find((r) => r.sku === sku)?.qty) / 1000;
    expect(bookQty).toBeGreaterThan(2);
    await ok({
      action: 'style',
      style: {
        code: 'CAP',
        name: 'Cap',
        hsn: '6505',
        sizes: ['FREE'],
        colours: ['Red'],
        mrp: 49900,
        rsp: 49900,
        wsp: 25000,
      },
    });
    const other = (
      (await ok({ action: 'lookup', q: 'CAP' })).items as { sku: string }[]
    )[0]?.sku as string;
    const count = (
      rows: Record<string, string>[],
      dryRun: boolean,
      full = false,
      date = '2027-04-20',
    ) =>
      erp({ action: 'stockCount', dryRun, unit, site: wh, date, full, rows });
    const check = (
      await count(
        [
          { sku, qty: String(bookQty - 2) },
          { sku: other, qty: '1' },
        ],
        true,
      )
    ).body;
    expect(check.results[1].errors).toEqual(['NO_COST']);
    expect(
      (await count([{ sku, qty: String(bookQty) }], false, false, '2027-03-31'))
        .body,
    ).toMatchObject({ code: 'PERIOD_LOCKED' });
    // A full count also lists what the file leaves out, at zero.
    const full = (await count([{ sku, qty: String(bookQty) }], true, true))
      .body;
    expect(full.summary.matched).toBe(1);
    for (const l of full.lines.filter((l: { line: number | null }) => !l.line))
      expect(l).toMatchObject({ counted: 0 });
    const counted = await ok({
      action: 'stockCount',
      dryRun: false,
      unit,
      site: wh,
      date: '2027-04-20',
      full: false,
      note: 'Rack A',
      rows: [
        { sku, qty: String(bookQty - 2) },
        { sku: other, qty: '1', rate: '200' },
      ],
    });
    expect(counted).toMatchObject({
      committed: true,
      summary: { shortQty: 2000, excessQty: 1000, excessValue: 20000 },
    });
    const shortValue = (counted.summary as { shortValue: number }).shortValue;
    expect(shortValue).toBeGreaterThan(0);
    const counted2 = (await ok({ action: 'stock', site: wh, q: '' })).stock as {
      sku: string;
      qty: string;
    }[];
    expect(Number(counted2.find((r) => r.sku === sku)?.qty)).toBe(
      (bookQty - 2) * 1000,
    );
    expect(Number(counted2.find((r) => r.sku === other)?.qty)).toBe(1000);
    expect(
      (await ok({ action: 'stockCounts', site: wh })).counts,
    ).toMatchObject([
      {
        date: '2027-04-20',
        full: false,
        note: 'Rack A',
        lines: 2,
        shortValue: String(shortValue),
        excessValue: '20000',
      },
    ]);
    const countId = (counted as { id: string }).id;
    expect(
      (await ok({ action: 'stockCountLines', id: countId })).lines,
    ).toMatchObject([
      { sku, diff: '-2000', value: String(-shortValue) },
      { sku: other, book: '0', counted: '1000', diff: '1000', value: '20000' },
    ]);
    const shrink = (
      await ok({ action: 'ledger', account: acc('STOCK_SHORTAGE') })
    ).lines as { reference: string; debit: string; credit: string }[];
    expect(
      shrink.filter((l) => l.reference === 'COUNT 2027-04-20'),
    ).toMatchObject([
      { debit: String(shortValue), credit: '0' },
      { debit: '0', credit: '20000' },
    ]);
    await db.withTenant({ userId: me.id, orgId: shop }, async (tx) => {
      expect(
        (await tx.execute(sql`select * from erp_inventory_gap()`)).rows,
      ).toEqual([]);
      expect(
        (await tx.execute(sql`select * from erp_stock_mismatches()`)).rows,
      ).toEqual([]);
    });
    // After shop-in-shop sales, returns and transfers, the website still
    // shows exactly the ERP's whole pieces.
    for (const r of await mirror()) expect(r.site).toBe(r.erp);
    vi.unstubAllEnvs();
  }, 90000);
  it('ERP connections: keys sealed, tested on save, never returned', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    vi.stubEnv(
      'WEBSITE_ENCRYPTION_KEY',
      Buffer.alloc(32, 9).toString('base64'),
    );
    const owner = identity,
      headers = bearer(owner.sub);
    await bootstrap(headers);
    const shop = (
      await app.inject({
        method: 'POST',
        url: '/v1/me/shop',
        headers,
        payload: {
          name: 'Blythe',
          kind: 'retailer',
          city: 'Delhi',
          phone: '9876543210',
        },
      })
    ).json().id as string;
    const admin = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = admin;
    const staff = accountViewSchema.parse(
      (await bootstrap(bearer(admin.sub))).json(),
    );
    await postgres.provisionAdmin(platform.orgId, staff.id);
    await app.inject({
      method: 'POST',
      url: '/v1/me/console',
      headers: { ...bearer(admin.sub), 'idempotency-key': randomUUID() },
      payload: {
        action: 'grant',
        shop,
        feature: 'erp',
        end: new Date(Date.now() + 86400000).toISOString(),
        note: 'pilot',
      },
    });
    identity = owner;
    const erp = async (payload: Record<string, unknown>) => {
      const r = await app.inject({
        method: 'POST',
        url: `/v1/me/erp/${shop}`,
        headers,
        payload,
      });
      return { status: r.statusCode, body: r.json() };
    };
    const outside: string[] = [];
    const realFetch = globalThis.fetch;
    let shiprocketOk = false;
    vi.stubGlobal(
      'fetch',
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.startsWith('https://api.razorpay.com/')) {
          outside.push(url);
          const auth = new Headers(init?.headers).get('authorization') ?? '';
          const good =
            auth ===
            'Basic ' +
              Buffer.from('rzp_test_ABCDEF1234:right-secret').toString(
                'base64',
              );
          return new Response('{}', { status: good ? 200 : 401 });
        }
        if (url.startsWith('https://apiv2.shiprocket.in/')) {
          outside.push(url);
          return shiprocketOk
            ? Response.json({ token: 't' })
            : new Response('{}', { status: 503 });
        }
        if (url.startsWith('https://graph.facebook.com/')) {
          outside.push(url);
          return Response.json({
            display_phone_number: '+91 96436 25904',
            verified_name: 'Blythe Diva',
          });
        }
        return realFetch(input, init);
      },
    );
    try {
      expect((await erp({ action: 'connections' })).body).toEqual({
        connections: [],
        // Connect with Facebook stays hidden until the Meta app is set up.
        whatsappSignup: null,
      });
      // Wrong secret: saved, but the test says the keys were refused.
      const wrong = await erp({
        action: 'connectionSave',
        credentials: {
          provider: 'razorpay',
          keyId: 'rzp_test_ABCDEF1234',
          keySecret: 'wrong-secret',
        },
      });
      expect(wrong.body).toMatchObject({
        status: 'failed',
        problem: 'KEYS_REFUSED',
      });
      const right = await erp({
        action: 'connectionSave',
        credentials: {
          provider: 'razorpay',
          keyId: 'rzp_test_ABCDEF1234',
          keySecret: 'right-secret',
        },
      });
      expect(right.body).toMatchObject({ status: 'ok', problem: null });
      // Shiprocket down: the keys stay, and a later test passes.
      const ship = await erp({
        action: 'connectionSave',
        credentials: {
          provider: 'shiprocket',
          email: 'api@blythe.example',
          password: 'secret-pass',
        },
      });
      expect(ship.body).toMatchObject({
        status: 'failed',
        problem: 'UNREACHABLE',
      });
      shiprocketOk = true;
      expect(
        (await erp({ action: 'connectionTest', provider: 'shiprocket' })).body,
      ).toMatchObject({ status: 'ok' });
      const wa = await erp({
        action: 'connectionSave',
        credentials: {
          provider: 'whatsapp',
          phoneNumberId: '123456789012346',
          accessToken: 'EAAG' + 'x'.repeat(40),
        },
      });
      expect(wa.body).toMatchObject({ status: 'ok' });
      const list = (await erp({ action: 'connections' })).body as {
        connections: { provider: string; hint: string; status: string }[];
      };
      expect(
        list.connections.map((c) => [c.provider, c.status, c.hint]),
      ).toEqual([
        ['razorpay', 'ok', 'rzp_test_…1234'],
        ['shiprocket', 'ok', 'api@blythe.example'],
        ['whatsapp', 'ok', '+91 96436 25904 · Blythe Diva'],
      ]);
      // Secrets never come back, and are sealed at rest.
      expect(JSON.stringify(list)).not.toContain('right-secret');
      expect(JSON.stringify(list)).not.toContain('secret-pass');
      expect(
        outside.some((u) => u.includes('graph.facebook.com/123456789012346')),
      ).toBe(true);
      // Remove, then test again: nothing left to test.
      expect(
        (await erp({ action: 'connectionRemove', provider: 'shiprocket' }))
          .status,
      ).toBe(200);
      expect(
        (await erp({ action: 'connectionTest', provider: 'shiprocket' }))
          .status,
      ).toBe(404);
      // A bad key ID is refused before anything is stored.
      expect(
        (
          await erp({
            action: 'connectionSave',
            credentials: {
              provider: 'razorpay',
              keyId: 'nope',
              keySecret: 'right-secret',
            },
          })
        ).status,
      ).toBe(400);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  }, 60000);
  it('ERP connections: independent shops keep their own signed WhatsApp messages and working credentials', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    vi.stubEnv(
      'WEBSITE_ENCRYPTION_KEY',
      Buffer.alloc(32, 9).toString('base64'),
    );
    const secret = 'isolated-signature-fixture';
    vi.stubEnv('META_APP_SECRET', secret);
    const actor = () => {
      const sub = randomUUID();
      return { sub, email: sub + '@example.invalid', verified: true };
    };
    const admin = actor();
    async function retailer(name: string) {
      const owner = actor();
      identity = owner;
      const headers = bearer(owner.sub);
      await bootstrap(headers);
      const shop = (
        await app.inject({
          method: 'POST',
          url: '/v1/me/shop',
          headers,
          payload: {
            name,
            kind: 'retailer',
            city: 'Delhi',
            phone: '9876543210',
          },
        })
      ).json().id as string;
      identity = admin;
      const grant = await app.inject({
        method: 'POST',
        url: '/v1/me/console',
        headers: { ...bearer(admin.sub), 'idempotency-key': randomUUID() },
        payload: {
          action: 'grant',
          shop,
          feature: 'erp',
          end: new Date(Date.now() + 86400000).toISOString(),
          note: 'isolated trial',
        },
      });
      expect(grant.statusCode).toBe(200);
      return {
        shop,
        async erp(payload: Record<string, unknown>, target = shop) {
          identity = owner;
          const r = await app.inject({
            method: 'POST',
            url: '/v1/me/erp/' + target,
            headers,
            payload,
          });
          return { status: r.statusCode, body: r.json() as unknown };
        },
      };
    }
    const first = '800000000000001',
      second = '800000000000002';
    const good = 'fixture-valid-credentials-12345';
    const save = (phoneNumberId: string, accessToken = good) => ({
      action: 'connectionSave',
      credentials: { provider: 'whatsapp', phoneNumberId, accessToken },
    });
    async function deliver(phone: string, body: string, suffix = '') {
      const payload = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: phone },
                  messages: [
                    {
                      from: '919000000000',
                      type: 'text',
                      text: { body },
                      id: 'wamid.local.' + phone + suffix,
                      timestamp: String(now()),
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      return app.inject({
        method: 'POST',
        url: '/v1/webhooks/whatsapp',
        payload,
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256':
            'sha256=' +
            createHmac('sha256', secret).update(payload).digest('hex'),
        },
      });
    }
    try {
      identity = admin;
      const staff = accountViewSchema.parse((await bootstrap()).json());
      await postgres.provisionAdmin(platform.orgId, staff.id);
      const a = await retailer('Shop A');
      const b = await retailer('Shop B');
      expect(a.shop).not.toBe(b.shop);
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        if (!String(url).startsWith('https://graph.facebook.com/'))
          throw new Error('Unexpected provider');
        return new Headers(init?.headers).get('authorization') ===
          'Bearer ' + good
          ? Response.json({
              display_phone_number:
                'Fixture ' + (url.includes(first) ? 'A' : 'B'),
            })
          : Response.json({}, { status: 401 });
      });
      expect(await a.erp(save(first))).toMatchObject({
        status: 200,
        body: { status: 'ok' },
      });
      expect(await b.erp(save(first))).toMatchObject({
        status: 409,
        body: { code: 'WHATSAPP_NUMBER_IN_USE' },
      });
      expect(await b.erp({ action: 'connections' })).toMatchObject({
        body: { connections: [] },
      });
      expect(await b.erp(save(second))).toMatchObject({ status: 200 });
      expect(
        await a.erp(save(second, 'fixture-refused-credentials')),
      ).toMatchObject({ status: 422, body: { code: 'KEYS_REFUSED' } });
      expect(await a.erp(save(second))).toMatchObject({ status: 409 });
      expect(
        await a.erp({ action: 'connectionTest', provider: 'whatsapp' }),
      ).toMatchObject({ status: 200, body: { status: 'ok' } });
      expect((await deliver(first, 'Only for A')).statusCode).toBe(200);
      expect((await deliver(first, 'Only for A')).statusCode).toBe(200);
      expect((await deliver(second, 'Only for B')).statusCode).toBe(200);
      const list = { action: 'chats' };
      expect(await a.erp(list)).toMatchObject({
        status: 200,
        body: { chats: [{ preview: 'Only for A', unread: 1 }] },
      });
      expect(await b.erp(list)).toMatchObject({
        status: 200,
        body: { chats: [{ preview: 'Only for B', unread: 1 }] },
      });
      expect([403, 404]).toContain((await b.erp(list, a.shop)).status);
      const who = { action: 'shopper', phone: '9000000000' };
      expect((await deliver(first, 'STOP', '.stop')).statusCode).toBe(200);
      expect((await deliver(first, 'STOP', '.stop')).statusCode).toBe(200);
      expect(await a.erp(who)).toMatchObject({
        status: 200,
        body: { consent: [{ granted: false }] },
      });
      expect(await b.erp(who)).toMatchObject({
        status: 200,
        body: { consent: [] },
      });
      expect(
        await a.erp({ action: 'connectionRemove', provider: 'whatsapp' }),
      ).toMatchObject({ status: 200 });
      expect(await b.erp(save(first))).toMatchObject({ status: 200 });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  }, 60000);
  it('ERP sales: price list, credit hold, challans, GST invoice, credit note, receipts and service invoice', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const owner = identity,
      headers = bearer(owner.sub);
    const me = accountViewSchema.parse((await bootstrap(headers)).json());
    const shop = (
      await app.inject({
        method: 'POST',
        url: '/v1/me/shop',
        headers,
        payload: {
          name: 'Kapda Wholesale',
          kind: 'retailer',
          city: 'Surat',
          phone: '9876543210',
        },
      })
    ).json().id as string;
    const admin = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = admin;
    const staff = accountViewSchema.parse(
      (await bootstrap(bearer(admin.sub))).json(),
    );
    await postgres.provisionAdmin(platform.orgId, staff.id);
    await app.inject({
      method: 'POST',
      url: '/v1/me/console',
      headers: { ...bearer(admin.sub), 'idempotency-key': randomUUID() },
      payload: {
        action: 'grant',
        shop,
        feature: 'erp',
        end: new Date(Date.now() + 86400000).toISOString(),
        note: 'pilot',
      },
    });
    identity = owner;
    const erp = async (payload: Record<string, unknown>) => {
      const r = await app.inject({
        method: 'POST',
        url: `/v1/me/erp/${shop}`,
        headers,
        payload,
      });
      return { status: r.statusCode, body: r.json() };
    };
    const ok = async (payload: Record<string, unknown>) => {
      const r = await erp(payload);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    };
    const refused = async (payload: Record<string, unknown>, code: string) =>
      expect((await erp(payload)).body).toMatchObject({ code });

    const unit = (
      await ok({
        action: 'unit',
        code: 'MH',
        legalName: 'Kapda Wholesale LLP',
        gstin: '27AAPFU0939F1ZV',
      })
    ).id;
    const wh = (
      await ok({
        action: 'site',
        unit,
        code: 'WH1',
        name: 'Bhiwandi',
        kind: 'warehouse',
        stateCode: '27',
      })
    ).id;
    for (const docType of [
      'grc',
      'sales_order',
      'delivery_challan',
      'sales_invoice',
      'service_invoice',
      'sales_return',
      'receipt',
    ])
      await ok({
        action: 'series',
        unit,
        docType,
        fiscalYear: '2026-27',
        prefix: docType.slice(0, 3).toUpperCase() + '/',
        width: 5,
      });
    await ok({ action: 'financeSetup' });
    await ok({
      action: 'style',
      style: {
        code: 'SHIRT',
        name: 'Oxford Shirt',
        hsn: '6205',
        category: 'Shirt',
        brand: 'Kapda',
        sizes: ['M'],
        colours: ['Blue'],
        mrp: 199900,
        rsp: 199900,
        wsp: 100000,
      },
    });
    const item = (
      (await ok({ action: 'lookup', q: 'SHIRT' })).items as { id: string }[]
    )[0]?.id;
    const vendor = (
      await ok({
        action: 'vendor',
        code: 'LT',
        name: 'Local Tailor',
        stateCode: '27',
      })
    ).id;
    await ok({
      action: 'grc',
      unit,
      site: wh,
      vendor,
      date: '2026-12-01',
      lines: [{ item, qty: 20000, rate: 60000 }],
    });

    await refused(
      {
        action: 'priceList',
        code: 'BAD',
        name: 'Clash',
        rules: [
          {
            id: 'a',
            priority: 1,
            match: { category: 'Shirt' },
            mode: 'markdown',
            basis: 'rsp',
            bp: 4000,
          },
          {
            id: 'b',
            priority: 1,
            match: { brand: 'Kapda' },
            mode: 'fixed',
            price: 90000,
          },
        ],
      },
      'PRICE_RULES_CONFLICT',
    );
    const list = (
      await ok({
        action: 'priceList',
        code: 'DIST',
        name: 'Distributors',
        rules: [
          {
            id: 'shirts',
            priority: 10,
            match: { category: 'Shirt' },
            mode: 'markdown',
            basis: 'rsp',
            bp: 4000,
          },
        ],
      })
    ).id;
    const ka = '29AAPFU0939F1Z' + gstinCheckDigit('29AAPFU0939F1Z');
    const dealer = (
      await ok({
        action: 'customer',
        code: 'BLR1',
        name: 'Bengaluru Traders',
        gstin: ka,
        creditLimit: 1000000,
        creditDays: 45,
        priceList: list,
      })
    ).id;
    const local = (
      await ok({
        action: 'customer',
        code: 'TAILOR',
        name: 'Andheri Alterations',
        stateCode: '27',
      })
    ).id;

    // Price list price, then a credit hold that only the owner can release.
    const order = await ok({
      action: 'so',
      unit,
      site: wh,
      customer: dealer,
      date: '2026-12-02',
      lines: [{ item, qty: 10000 }],
    });
    expect(order).toMatchObject({ status: 'held', value: 1199400 + 59970 });
    const soList = (await ok({ action: 'salesDocs', kind: 'so' }))
      .documents as {
      id: string;
      version: number;
      lines: { id: string; rate: number; rule: string }[];
    }[];
    const line = soList[0]?.lines[0];
    expect(line).toMatchObject({ rate: 119940, rule: 'shirts' });
    await refused(
      {
        action: 'challan',
        so: order.id,
        date: '2026-12-03',
        lines: [{ soLine: line?.id, qty: 6000 }],
      },
      'SO_ON_CREDIT_HOLD',
    );
    await ok({
      action: 'soRelease',
      so: order.id,
      version: soList[0]?.version,
    });
    await refused(
      {
        action: 'challan',
        so: order.id,
        date: '2026-12-03',
        lines: [{ soLine: line?.id, qty: 11000 }],
      },
      'DISPATCH_EXCEEDS_ORDER',
    );
    const c1 = await ok({
      action: 'challan',
      so: order.id,
      date: '2026-12-03',
      lines: [{ soLine: line?.id, qty: 6000 }],
    });
    const c2 = await ok({
      action: 'challan',
      so: order.id,
      date: '2026-12-04',
      lines: [{ soLine: line?.id, qty: 4000 }],
    });
    expect(c1.cost + c2.cost).toBe(600000);
    expect(
      (
        (await ok({ action: 'salesDocs', kind: 'so' })).documents as {
          status: string;
        }[]
      )[0]?.status,
    ).toBe('closed');

    // One inter-state invoice for both challans: IGST, rounded, due after 45 days.
    const inv = await ok({
      action: 'salesInvoice',
      challans: [c1.id, c2.id],
      date: '2026-12-05',
    });
    expect(inv).toMatchObject({
      total: 1259400,
      dueDate: '2027-01-19',
      ewbRequired: false,
    });
    await refused(
      { action: 'salesInvoice', challans: [c2.id], date: '2026-12-05' },
      'CHALLAN_ALREADY_INVOICED',
    );

    // E-invoice JSON: lists what is missing, then builds once addresses exist.
    const missing = await ok({ action: 'einvoice', invoice: inv.id });
    expect(missing.problems).toEqual(
      expect.arrayContaining([
        { code: 'ADDRESS_MISSING', party: 'seller' },
        { code: 'PIN_MISSING', party: 'buyer' },
      ]),
    );
    await ok({
      action: 'unit',
      id: unit,
      version: 1,
      code: 'MH',
      legalName: 'Kapda Wholesale LLP',
      gstin: '27AAPFU0939F1ZV',
      address: 'Gala 7, Bhiwandi Road',
      city: 'Thane',
      pin: '421302',
    });
    await ok({
      action: 'customer',
      id: dealer,
      version: 1,
      code: 'BLR1',
      name: 'Bengaluru Traders',
      gstin: ka,
      creditLimit: 1000000,
      creditDays: 45,
      priceList: list,
      address: '12 MG Road',
      city: 'Bengaluru',
      pin: '560001',
    });
    const ein = await ok({ action: 'einvoice', invoice: inv.id });
    expect(ein.problems).toEqual([]);
    expect(ein.payload).toMatchObject({
      Version: '1.1',
      DocDtls: { Typ: 'INV', Dt: '05/12/2026' },
      SellerDtls: { Gstin: '27AAPFU0939F1ZV', Loc: 'Thane', Pin: 421302 },
      BuyerDtls: { Gstin: ka, Pos: '29', Pin: 560001 },
      ValDtls: { AssVal: 11994, IgstVal: 599.7, TotInvVal: 12594 },
    });

    // Credit note for 2 shirts: proportional value, stock back at cost.
    const invLine = (
      (await ok({ action: 'salesDocs', kind: 'invoice' })).documents as {
        lines: { id: string }[];
      }[]
    )[0]?.lines;
    const cn = await ok({
      action: 'salesReturn',
      invoice: inv.id,
      date: '2026-12-08',
      reason: 'Damaged in transit',
      lines: [{ line: invLine?.[0]?.id, qty: 2000 }],
    });
    await refused(
      {
        action: 'salesReturn',
        invoice: inv.id,
        date: '2026-12-08',
        reason: 'Again',
        lines: [
          { line: invLine?.[0]?.id, qty: 5000 },
          { line: invLine?.[1]?.id, qty: 4000 },
        ],
      },
      'RETURN_EXCEEDS_SOLD',
    );
    const bank = (
      (await ok({ action: 'view' })).accounts as {
        id: string;
        systemKey: string;
      }[]
    ).find((a) => a.systemKey === 'BANK')?.id;
    await ok({
      action: 'receipt',
      unit,
      customer: dealer,
      account: bank,
      date: '2026-12-10',
      amount: 500000,
      mode: 'neft',
      reference: 'UTR9',
    });
    const owed = 1259400 - cn.total - 500000;
    const ledger = await ok({ action: 'ledger', customer: dealer });
    expect(Number(ledger.lines.at(-1).balance)).toBe(owed);
    const custs = (await ok({ action: 'customers' })).customers as {
      id: string;
      outstanding: number;
    }[];
    expect(custs.find((x) => x.id === dealer)?.outstanding).toBe(owed);

    // Service invoice within the state: CGST + SGST at the SAC rate.
    const svc = await ok({
      action: 'serviceInvoice',
      unit,
      customer: local,
      date: '2026-12-11',
      lines: [
        {
          description: 'Alteration charges',
          sac: '998599',
          rate: 50000,
          taxBp: 1800,
        },
      ],
    });
    expect(svc.total).toBe(59000);

    // GST returns for December from the same books.
    const r1 = await ok({ action: 'gstr1', unit, month: '2026-12' });
    expect(r1.b2b).toHaveLength(1);
    expect(r1.b2b[0]).toMatchObject({ gstin: ka, value: 1259400, pos: '29' });
    expect(r1.b2b[0].rates).toEqual([
      { rate: 500, taxable: 1199400, igst: 59970, cgst: 0, sgst: 0 },
    ]);
    expect(r1.b2cs).toEqual([
      {
        pos: '27',
        rate: 1800,
        taxable: 50000,
        igst: 0,
        cgst: 4500,
        sgst: 4500,
      },
    ]);
    expect(r1.cdnr).toHaveLength(1);
    expect(
      r1.hsn.find(
        (h: { tab: string; hsn: string }) =>
          h.tab === 'b2b' && h.hsn === '6205',
      )?.qty,
    ).toBe(8);
    expect(r1.docs.map((d: { kind: string }) => d.kind)).toEqual([
      'Credit notes',
      'Invoices for outward supply',
      'Invoices for services',
    ]);
    const r3 = await ok({ action: 'gstr3b', unit, month: '2026-12' });
    expect(r3.outward.igst).toBe(59970 - r1.cdnr[0].rates[0].igst);
    expect(r3.cash).toEqual({ igst: r3.outward.igst, cgst: 4500, sgst: 4500 });
    const r2b = await ok({
      action: 'recon2b',
      unit,
      month: '2026-12',
      portal: [
        { gstin: ka, number: 'X-1', taxable: 100, tax: 5 },
        { gstin: ka, number: 'D-2', taxable: 3000, tax: 150 },
        { gstin: ka, number: 'D/002', taxable: 4000, tax: 200 },
      ],
    });
    expect(r2b.summary).toMatchObject({
      onlyInPortal: 1,
      match: 0,
      ambiguous: 2,
    });

    // Reports from the same books.
    const reg = await ok({ action: 'report', kind: 'sales', by: 'style' });
    expect(reg.rows).toEqual([
      {
        key: 'SHIRT',
        qty: 8,
        taxable: 959520,
        tax: 47976,
        cost: 480000,
        margin: 479520,
        marginBp: 4997,
      },
    ]);
    const aged = await ok({
      action: 'report',
      kind: 'receivables',
      to: '2027-02-20',
    });
    expect(
      aged.rows.find((r: { party: string }) => r.party === 'Bengaluru Traders'),
    ).toMatchObject({ total: owed, buckets: [0, 0, owed, 0, 0] });
    expect(
      aged.rows.find(
        (r: { party: string }) => r.party === 'Andheri Alterations',
      )?.total,
    ).toBe(59000);
    const fs = await ok({ action: 'report', kind: 'statements' });
    expect(fs.balanceSheet.totalAssets).toBe(
      fs.balanceSheet.totalLiabilitiesAndEquity,
    );
    const ageStock = await ok({
      action: 'report',
      kind: 'stockAge',
      by: 'store',
      to: '2026-12-31',
    });
    expect(ageStock.rows[0]).toMatchObject({
      key: 'WH1',
      qty: [12, 0, 0, 0, 0],
    });
    const ct = await ok({ action: 'report', kind: 'crossTab' });
    expect(ct.months).toEqual(['2026-12']);
    expect(ct.rows).toEqual([{ store: 'WH1', values: [959520] }]);

    const overview = {
      action: 'report',
      kind: 'dashboard',
      unit,
      from: '2026-12-01',
      to: '2026-12-31',
    };
    const dash = await ok(overview);
    expect(dash.current).toEqual({
      sales: 959520,
      cost: 480000,
      margin: 479520,
      rateBp: 4997,
    });
    expect(dash.locations).toMatchObject([
      { code: 'WH1', sales: 959520, stock: 720000 },
    ]);
    expect(dash.capital).toMatchObject({
      inventory: 720000,
      customers: owed + 59000,
      grni: 1200000,
      gap: 0,
      net: 720000 + owed + 59000 - 1200000,
    });
    // Home shows the same customer dues as the dashboard's working capital.
    expect((await ok({ action: 'today', on: '2026-12-31' })).receivable).toBe(
      owed + 59000,
    );
    // The dashboard's plain-words summary: facts always, an AI note on request.
    const brief = {
      action: 'dashboardBrief',
      unit,
      from: '2026-12-01',
      to: '2026-12-31',
    };
    const facts = (await ok(brief)).facts as { key: string; en: string }[];
    expect(facts.map((f) => f.key)).toEqual(
      expect.arrayContaining(['sales', 'margin', 'owed']),
    );
    expect(facts.find((f) => f.key === 'margin')?.en).toBe(
      'The margin was 50.0% of sales.',
    );
    expect(await ok({ ...brief, ai: true })).toMatchObject({
      summary: null,
      problem: 'AI_UNAVAILABLE',
    });
    vi.stubEnv('AI_PROVIDER', 'fake');
    vi.stubEnv('AI_ALLOW_CROSS_REGION', 'true');
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    const blocked = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('forbidden'));
    try {
      expect(await ok({ ...brief, ai: true })).toMatchObject({
        problem: 'AI_UNAVAILABLE',
      });
      expect(blocked).not.toHaveBeenCalled();
    } finally {
      blocked.mockRestore();
    }
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    vi.stubEnv('AWS_REGION', 'ap-south-1');
    const reply = (text: string) =>
      ({ output: { message: { content: [{ text }] } } }) as never;
    const note = facts
      .slice(0, 2)
      .map((f) => f.en)
      .join(' ');
    const model = vi
      .spyOn(BedrockRuntimeClient.prototype, 'send')
      .mockResolvedValueOnce(reply(note))
      .mockResolvedValueOnce(reply('Sales grew 37% thanks to the festival.'))
      .mockResolvedValueOnce(reply('["sales"]'))
      .mockResolvedValueOnce(reply('["invented"]'));
    try {
      expect(await ok({ ...brief, ai: true })).toMatchObject({
        summary: note,
        by: 'bedrock',
      });
      const sent = (model.mock.calls[0]?.[0] as ConverseCommand).input;
      expect(sent.messages?.[0]?.content?.[0]?.text).toContain(facts[0]?.en);
      // A note with figures of its own is not shown.
      expect(await ok({ ...brief, ai: true })).toMatchObject({
        summary: null,
        problem: 'AI_OFF_FACTS',
      });
      const ask = { ...brief, ai: true, question: 'Kitni bikri hui?' };
      expect(await ok(ask)).toMatchObject({
        by: 'bedrock',
        answer: [facts.find((f) => f.key === 'sales')],
      });
      expect(
        (model.mock.calls[2]?.[0] as ConverseCommand).input.messages?.[0]
          ?.content?.[0]?.text,
      ).not.toContain(facts[0]?.en);
      expect(await ok(ask)).toMatchObject({ problem: 'NO_ANSWER' });
      expect(await ok({ ...ask, question: 'Call 9876543210' })).toMatchObject({
        problem: 'PRIVATE_QUESTION',
      });
      expect(model).toHaveBeenCalledTimes(4);
      // A fresh processing permission allows automatic report routing.
      await db.withTenant({ orgId: shop, userId: me.id }, async (tx) => {
        await tx.execute(
          sql`insert into label_settings(id,org_id,created_by,config)values(gen_random_uuid(),${shop},${me.id},'{"externalProcessing":true,"margin":null,"grants":{},"consent":true,"paidLimit":0}'::jsonb)`,
        );
      });
      vi.stubEnv('LABEL_EXTERNAL_AI', 'true');
      vi.stubEnv('LABEL_PROCESSING_APPROVED', 'true');
      vi.stubEnv('DEEPSEEK_API_KEY', 'synthetic-report-key');
      const remote = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          Response.json({ choices: [{ message: { content: '["margin"]' } }] }),
        );
      try {
        expect(await ok(ask)).toMatchObject({
          by: 'deepseek',
          answer: [facts.find((f) => f.key === 'margin')],
        });
        expect(remote).toHaveBeenCalledOnce();
        const request = String(remote.mock.calls[0]?.[1]?.body);
        expect(request).toContain(ask.question);
        expect(request).not.toContain('50.0%');
        expect(request).not.toContain('image_url');
        vi.stubEnv('AI_PROVIDER', 'fake');
        expect(await ok(ask)).toMatchObject({ problem: 'AI_UNAVAILABLE' });
        expect(remote).toHaveBeenCalledOnce();
      } finally {
        remote.mockRestore();
        vi.stubEnv('AI_PROVIDER', 'bedrock');
        vi.stubEnv('LABEL_EXTERNAL_AI', undefined);
        vi.stubEnv('LABEL_PROCESSING_APPROVED', undefined);
        vi.stubEnv('DEEPSEEK_API_KEY', undefined);
        vi.stubEnv('AI_ALLOW_CROSS_REGION', 'true');
        await db.withTenant({ orgId: shop, userId: me.id }, async (tx) => {
          await tx.execute(
            sql`update label_settings set config=config-'externalProcessing' where org_id=${shop}`,
          );
        });
      }
      model
        .mockResolvedValueOnce(reply('wrong schema'))
        .mockResolvedValueOnce(reply('["margin"]'));
      expect(await ok(ask)).toMatchObject({
        by: 'bedrock',
        answer: [facts.find((f) => f.key === 'margin')],
      });
      const attempts = await db.withTenant(
        { orgId: shop, userId: me.id },
        async (tx) =>
          (
            await tx.execute(
              sql`select count(*)::int n,count(*) filter(where a.status like 'failed:%')::int failures from ai_call a join usage_event u on u.id=a.id where u.metric='ai_brief' and a.provider=u.provider and a.tokens is not null and length(a.model)>0`,
            )
          ).rows,
      );
      expect(attempts).toEqual([{ n: 7, failures: 3 }]);
      // An unanswered request consumes the last slot for the shop.
      await db.withTenant({ orgId: shop, userId: me.id }, async (tx) => {
        await tx.execute(sql`insert into usage_event(id,org_id,created_by,metric,units,provider)
         select gen_random_uuid(),${shop},${me.id},'ai_brief',1,'bedrock' from generate_series(1,32)`);
      });
      model.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'));
      expect(await ok(ask)).toMatchObject({ problem: 'AI_UNAVAILABLE' });
      expect(await ok(ask)).toMatchObject({ problem: 'AI_DAILY_LIMIT' });
      expect(model).toHaveBeenCalledTimes(7);
    } finally {
      model.mockRestore();
      vi.stubEnv('AI_PROVIDER', 'fake');
      vi.stubEnv('AWS_REGION', undefined);
      vi.stubEnv('GEMINI_API_KEY', '');
      vi.stubEnv('AI_ALLOW_CROSS_REGION', 'false');
    }
    expect(dash.inventory.bands).toEqual([720000, 0, 0, 0, 0]);
    const before = await ok({ ...overview, to: '2026-12-02' });
    expect(before.inventory.total).toBe(1200000);
    expect(before.current.sales).toBe(0);
    expect(before.capital.net).toBe(0);
    const historical = await ok({
      ...overview,
      kind: 'stockAge',
      by: 'store',
      to: '2026-12-02',
    });
    expect(historical.rows[0].qty).toEqual([20, 0, 0, 0, 0]);
    for (const [to, band] of [
      ['2026-12-31', 0],
      ['2027-01-01', 1],
      ['2027-01-31', 2],
      ['2027-03-02', 3],
      ['2027-05-31', 4],
    ] as const) {
      const agedDashboard = await ok({ ...overview, to });
      expect(agedDashboard.inventory.bands[band]).toBeGreaterThanOrEqual(
        600000,
      );
    }
    const returns = await ok({
      ...overview,
      from: '2026-12-06',
      to: '2026-12-08',
    });
    expect(returns.current).toMatchObject({ sales: -239880, rateBp: null });
    expect(returns.previous.sales).toBe(1199400);
    await refused({ ...overview, site: wh }, 'INVALID_SCOPE');
    await refused({ ...overview, from: '2027-01-01' }, 'INVALID_PERIOD');
    await refused({ ...overview, to: undefined }, 'INVALID_PERIOD');
    await refused({ ...overview, to: '2028-01-01' }, 'INVALID_PERIOD');

    // The receivable belongs to documents; the books tie out.
    const recv = (
      (await ok({ action: 'view' })).accounts as {
        id: string;
        systemKey: string;
      }[]
    ).find((a) => a.systemKey === 'CUSTOMER_RECEIVABLE')?.id;
    await refused(
      {
        action: 'journal',
        unit,
        date: '2026-12-12',
        narration: 'Write off',
        lines: [
          { account: recv, debit: 0, credit: 100 },
          { account: bank, debit: 100, credit: 0 },
        ],
      },
      'SYSTEM_ACCOUNT_LOCKED',
    );
    // Payment link through the shop's own Razorpay: paid once, booked once.
    vi.stubEnv(
      'WEBSITE_ENCRYPTION_KEY',
      Buffer.alloc(32, 7).toString('base64'),
    );
    const sent: { url: string; body: unknown }[] = [];
    let remote = 'created';
    const realFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        if (!url.startsWith('https://api.razorpay.com/'))
          return realFetch(input, init);
        sent.push({
          url,
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        if (url.endsWith('/v1/payments?count=1')) return Response.json({});
        if (url.endsWith('/v1/payment_links'))
          return Response.json({
            id: 'plink_TestLink000' + sent.length,
            short_url: 'https://rzp.io/rzp/AbCd1234',
            status: 'created',
          });
        if (url.endsWith('/cancel'))
          return Response.json({ status: 'cancelled' });
        return Response.json({
          status: remote,
          amount_paid: remote === 'paid' ? 100000 : 0,
          payments:
            remote === 'paid'
              ? [{ payment_id: 'pay_TestPay0001', status: 'captured' }]
              : [],
        });
      },
    );
    try {
      await refused(
        { action: 'paymentLink', invoice: inv.id, account: bank },
        'RAZORPAY_NOT_CONNECTED',
      );
      await ok({
        action: 'connectionSave',
        credentials: {
          provider: 'razorpay',
          keyId: 'rzp_test_ABCDEF1234',
          keySecret: 'right-secret',
        },
      });
      const cash = (
        (await ok({ action: 'view' })).accounts as {
          id: string;
          systemKey: string;
        }[]
      ).find((a) => a.systemKey === 'CASH')?.id;
      await refused(
        { action: 'paymentLink', invoice: inv.id, account: cash },
        'NOT_A_BANK_ACCOUNT',
      );
      await refused(
        {
          action: 'paymentLink',
          invoice: inv.id,
          account: bank,
          amount: 99_000_000,
        },
        'MORE_THAN_INVOICE',
      );
      const link = await ok({
        action: 'paymentLink',
        invoice: inv.id,
        account: bank,
        amount: 100000,
      });
      expect(link).toMatchObject({
        url: 'https://rzp.io/rzp/AbCd1234',
        amount: 100000,
        status: 'created',
      });
      expect(sent.at(-1)?.body).toMatchObject({
        amount: 100000,
        currency: 'INR',
        notify: { sms: false, email: false },
        customer: { name: 'Bengaluru Traders' },
      });
      await refused(
        { action: 'paymentLink', invoice: inv.id, account: bank },
        'LINK_ALREADY_OPEN',
      );
      expect(
        await ok({ action: 'paymentLinkCheck', id: link.id }),
      ).toMatchObject({ status: 'created' });
      const before = (await ok({ action: 'customers' })).customers.find(
        (x: { id: string }) => x.id === dealer,
      ).outstanding;
      remote = 'paid';
      const paid = await ok({ action: 'paymentLinkCheck', id: link.id });
      expect(paid).toMatchObject({ status: 'paid' });
      // A second check books nothing more.
      expect(
        await ok({ action: 'paymentLinkCheck', id: link.id }),
      ).toMatchObject({ status: 'paid' });
      const after = (await ok({ action: 'customers' })).customers.find(
        (x: { id: string }) => x.id === dealer,
      ).outstanding;
      expect(before - after).toBe(100000);
      expect(
        (await ok({ action: 'paymentLinks', invoice: inv.id })).links,
      ).toEqual([
        expect.objectContaining({
          status: 'paid',
          receiptNo: paid.receiptNo,
        }),
      ]);
      // A fresh link can be made and cancelled.
      remote = 'created';
      const again = await ok({
        action: 'paymentLink',
        invoice: inv.id,
        account: bank,
        amount: 5000,
      });
      expect(
        await ok({ action: 'paymentLinkCancel', id: again.id }),
      ).toMatchObject({ status: 'cancelled' });
      await refused(
        { action: 'paymentLinkCancel', id: again.id },
        'LINK_NOT_OPEN',
      );
    } finally {
      vi.stubGlobal('fetch', realFetch);
    }

    // WhatsApp: the invoice goes from the shop's own number with its template.
    const posted: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        if (!url.startsWith('https://graph.facebook.com/'))
          return realFetch(input, init);
        if (!init?.body)
          return Response.json({
            display_phone_number: '+91 96436 25904',
            verified_name: 'Kapda Wholesale',
          });
        const sentBody = JSON.parse(String(init.body)) as {
          template: { name: string };
        };
        posted.push(sentBody);
        return sentBody.template.name === 'bill_ready'
          ? Response.json({ messages: [{ id: 'wamid.TEST' + posted.length }] })
          : Response.json({ error: { code: 132001 } }, { status: 404 });
      },
    );
    try {
      await refused(
        { action: 'whatsappSend', kind: 'invoice', id: inv.id },
        'NO_PHONE',
      );
      await ok({
        action: 'customer',
        id: dealer,
        version: 2,
        code: 'BLR1',
        name: 'Bengaluru Traders',
        gstin: ka,
        creditLimit: 1000000,
        creditDays: 45,
        priceList: list,
        address: '12 MG Road',
        city: 'Bengaluru',
        pin: '560001',
        phone: '9876543210',
      });
      await refused(
        { action: 'whatsappSend', kind: 'invoice', id: inv.id },
        'WHATSAPP_NOT_CONNECTED',
      );
      const token = 'EAAG' + 'x'.repeat(40);
      await ok({
        action: 'connectionSave',
        credentials: {
          provider: 'whatsapp',
          phoneNumberId: '123456789012345',
          accessToken: token,
          billTemplate: 'missing_tpl',
        },
      });
      expect(
        await ok({ action: 'whatsappSend', kind: 'invoice', id: inv.id }),
      ).toMatchObject({ status: 'failed', problem: 'TEMPLATE_REFUSED' });
      await ok({
        action: 'connectionSave',
        credentials: {
          provider: 'whatsapp',
          phoneNumberId: '123456789012345',
          accessToken: token,
        },
      });
      expect(
        await ok({ action: 'whatsappSend', kind: 'invoice', id: inv.id }),
      ).toMatchObject({ status: 'sent', problem: null, to: '…3210' });
      expect(posted.at(-1)).toEqual({
        messaging_product: 'whatsapp',
        to: '919876543210',
        type: 'template',
        template: {
          name: 'bill_ready',
          language: { code: 'en' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: 'Bengaluru Traders' },
                { type: 'text', text: 'Kapda Wholesale LLP' },
                { type: 'text', text: inv.docNo },
                { type: 'text', text: '₹12,594.00' },
              ],
            },
          ],
        },
      });
      await refused(
        { action: 'whatsappSend', kind: 'invoice', id: inv.id },
        'ALREADY_SENT',
      );
      const log = (
        await ok({ action: 'whatsappSent', kind: 'invoice', id: inv.id })
      ).messages as { status: string; problem: string | null }[];
      expect(log.map((m) => [m.status, m.problem])).toEqual([
        ['sent', null],
        ['failed', 'TEMPLATE_REFUSED'],
      ]);
      // Only the bill that went out counts toward the shop's WhatsApp use.
      const used = await db.withTenant(
        { orgId: shop, userId: me.id },
        async (tx) =>
          (
            await tx.execute(
              sql`select count(*)::int n from usage_event where metric='whatsapp' and provider='meta'`,
            )
          ).rows,
      );
      expect(used).toEqual([{ n: 1 }]);
    } finally {
      vi.stubGlobal('fetch', realFetch);
    }

    // Shiprocket: book a challan, wait out a low wallet, track, label, cancel.
    const orders: Record<string, unknown>[] = [];
    let walletLow = true;
    vi.stubGlobal(
      'fetch',
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        if (!url.startsWith('https://apiv2.shiprocket.in/'))
          return realFetch(input, init);
        const path = url.replace('https://apiv2.shiprocket.in/v1/external', '');
        if (path === '/auth/login') return Response.json({ token: 'srtoken' });
        if (
          new Headers(init?.headers).get('authorization') !== 'Bearer srtoken'
        )
          return new Response('{}', { status: 401 });
        if (path === '/orders/create/adhoc') {
          orders.push(JSON.parse(String(init?.body)));
          return Response.json({
            order_id: 100 + orders.length,
            shipment_id: 200 + orders.length,
            status: 'NEW',
          });
        }
        if (path === '/courier/assign/awb')
          return walletLow
            ? Response.json(
                { message: 'Insufficient wallet balance' },
                { status: 400 },
              )
            : Response.json({
                awb_assign_status: 1,
                response: {
                  data: {
                    awb_code:
                      'AWB' + JSON.parse(String(init?.body)).shipment_id,
                    courier_name: 'Delhivery',
                  },
                },
              });
        if (path === '/courier/generate/pickup') return Response.json({});
        if (path.startsWith('/courier/track/awb/'))
          return Response.json({
            tracking_data: {
              shipment_track: [{ current_status: 'IN TRANSIT' }],
            },
          });
        if (path === '/courier/generate/label')
          return Response.json({
            label_created: 1,
            label_url: 'https://labels.example.com/label.pdf',
          });
        if (path === '/orders/cancel') return Response.json({});
        return new Response('{}', { status: 404 });
      },
    );
    try {
      const box = {
        weightGrams: 800,
        lengthCm: 30,
        breadthCm: 20,
        heightCm: 10,
        cod: false,
      };
      await refused(
        { action: 'shipmentBook', challan: c1.id, ...box },
        'SHIPROCKET_NOT_CONNECTED',
      );
      await ok({
        action: 'connectionSave',
        credentials: {
          provider: 'shiprocket',
          email: 'api@example.com',
          password: 'secret-pass',
          pickupLocation: 'Bhiwandi',
        },
      });
      const first = await ok({
        action: 'shipmentBook',
        challan: c1.id,
        ...box,
      });
      expect(first).toMatchObject({ awb: null, problem: 'WALLET_LOW' });
      expect(orders[0]).toMatchObject({
        order_id: c1.docNo,
        pickup_location: 'Bhiwandi',
        billing_city: 'Bengaluru',
        billing_pincode: '560001',
        billing_state: 'Karnataka',
        billing_phone: '9876543210',
        payment_method: 'Prepaid',
        weight: 0.8,
        order_items: [expect.objectContaining({ units: 6 })],
      });
      await refused(
        { action: 'shipmentBook', challan: c1.id, ...box },
        'SHIPMENT_EXISTS',
      );
      await refused(
        { action: 'shipmentLabel', id: first.id },
        'NO_COURIER_YET',
      );
      walletLow = false;
      expect(await ok({ action: 'shipmentTrack', id: first.id })).toMatchObject(
        { awb: 'AWB201', courier: 'Delhivery' },
      );
      expect(await ok({ action: 'shipmentTrack', id: first.id })).toMatchObject(
        { status: 'in_transit', tracking: 'IN TRANSIT' },
      );
      await refused(
        { action: 'shipmentCancel', id: first.id },
        'NOT_CANCELLABLE',
      );
      expect(await ok({ action: 'shipmentLabel', id: first.id })).toEqual({
        url: 'https://labels.example.com/label.pdf',
      });
      // Cancel before pickup, then book the same challan again.
      const second = await ok({
        action: 'shipmentBook',
        challan: c2.id,
        ...box,
        cod: true,
      });
      expect(second).toMatchObject({ awb: 'AWB202', problem: null });
      expect(orders[1]).toMatchObject({ payment_method: 'COD' });
      expect(
        await ok({ action: 'shipmentCancel', id: second.id }),
      ).toMatchObject({ status: 'cancelled' });
      await ok({ action: 'shipmentBook', challan: c2.id, ...box });
      expect(orders[2]).toMatchObject({ order_id: c2.docNo + '-2' });
      expect(
        (await ok({ action: 'shipments', challan: c2.id })).shipments.map(
          (x: { status: string }) => x.status,
        ),
      ).toEqual(['booked', 'cancelled']);
    } finally {
      vi.stubGlobal('fetch', realFetch);
    }

    const tb = await ok({ action: 'trial' });
    expect(tb.debit).toBe(tb.credit);
    await db.withTenant({ userId: me.id, orgId: shop }, async (tx) => {
      expect(
        (await tx.execute(sql`select * from erp_inventory_gap()`)).rows,
      ).toEqual([]);
      expect(
        (await tx.execute(sql`select * from erp_stock_mismatches()`)).rows,
      ).toEqual([]);
      expect(
        (
          await tx.execute(
            sql`select count(*)::int n from erp_outbox where processed_at is null`,
          )
        ).rows[0],
      ).toEqual({ n: 0 });
    });
  }, 90000);
  it('ERP production: BOM with shrinkage, job work issue, landed receipt, cancel, return and close', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const owner = identity,
      headers = bearer(owner.sub);
    const me = accountViewSchema.parse((await bootstrap(headers)).json());
    const shop = (
      await app.inject({
        method: 'POST',
        url: '/v1/me/shop',
        headers,
        payload: {
          name: 'Kapda Works',
          kind: 'retailer',
          city: 'Tiruppur',
          phone: '9876543210',
        },
      })
    ).json().id as string;
    const admin = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = admin;
    const staff = accountViewSchema.parse(
      (await bootstrap(bearer(admin.sub))).json(),
    );
    await postgres.provisionAdmin(platform.orgId, staff.id);
    await app.inject({
      method: 'POST',
      url: '/v1/me/console',
      headers: { ...bearer(admin.sub), 'idempotency-key': randomUUID() },
      payload: {
        action: 'grant',
        shop,
        feature: 'erp',
        end: new Date(Date.now() + 86400000).toISOString(),
        note: 'pilot',
      },
    });
    identity = owner;
    const erp = async (payload: Record<string, unknown>) => {
      const r = await app.inject({
        method: 'POST',
        url: `/v1/me/erp/${shop}`,
        headers,
        payload,
      });
      return { status: r.statusCode, body: r.json() };
    };
    const ok = async (payload: Record<string, unknown>) => {
      const r = await erp(payload);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    };
    const refused = async (payload: Record<string, unknown>, code: string) =>
      expect((await erp(payload)).body).toMatchObject({ code });

    const unit = (
      await ok({
        action: 'unit',
        code: 'TN',
        legalName: 'Kapda Works LLP',
        gstin: '33AAPFU0939F1Z' + gstinCheckDigit('33AAPFU0939F1Z'),
      })
    ).id;
    const wh = (
      await ok({
        action: 'site',
        unit,
        code: 'FAC',
        name: 'Factory store',
        kind: 'warehouse',
        stateCode: '33',
      })
    ).id;
    for (const docType of ['grc', 'job_order', 'job_receipt'])
      await ok({
        action: 'series',
        unit,
        docType,
        fiscalYear: '2026-27',
        prefix: docType.slice(0, 3).toUpperCase() + '/',
        width: 5,
      });
    expect((await ok({ action: 'financeSetup' })).accounts).toBe(31);
    for (const [code, hsn, uom, price] of [
      ['FABRIC', '5208', 'MTR', 30000],
      ['BUTTON', '9606', 'PCS', 500],
      ['SHIRT', '6205', 'PCS', 129900],
    ] as const)
      await ok({
        action: 'style',
        style: {
          code,
          name: code,
          hsn,
          uom,
          sizes: ['STD'],
          colours: ['White'],
          mrp: price,
          rsp: price,
          wsp: price,
        },
      });
    const id = async (q: string): Promise<string> =>
      ((await ok({ action: 'lookup', q })).items as { id: string }[])[0]
        ?.id as string;
    const fabric = await id('FABRIC'),
      button = await id('BUTTON'),
      shirt = await id('SHIRT');
    const mill = (
      await ok({
        action: 'vendor',
        code: 'MILL',
        name: 'Erode Mills',
        stateCode: '33',
      })
    ).id;
    const jobber = (
      await ok({
        action: 'vendor',
        code: 'STITCH',
        name: 'Stitch Unit',
        stateCode: '33',
      })
    ).id;
    await ok({
      action: 'grc',
      unit,
      site: wh,
      vendor: mill,
      date: '2026-12-01',
      lines: [
        { item: fabric, qty: 100000, rate: 20000 },
        { item: button, qty: 1000000, rate: 200 },
      ],
    });

    await refused(
      {
        action: 'bom',
        item: shirt,
        lines: [{ material: shirt, perPiece: 1000 }],
      },
      'BOM_SELF_REFERENCE',
    );
    expect(
      await ok({
        action: 'bom',
        item: shirt,
        chargePerPiece: 15000,
        lines: [
          { material: fabric, perPiece: 1500, shrinkBp: 500 },
          { material: button, perPiece: 8000 },
        ],
      }),
    ).toMatchObject({ version: 1 });
    // Cost sheet: 1.575 m of fabric at ₹200, 8 buttons at ₹2, ₹150 job
    // charge and ₹10 overheads = ₹491 a shirt; 100% markup, 5% GST.
    expect(
      await ok({
        action: 'costSheet',
        item: shirt,
        pricing: { markupBp: 10000 },
        overheadPerPiece: 1000,
        date: '2026-12-10',
      }),
    ).toMatchObject({
      bomVersion: 1,
      missing: [],
      material: 33100,
      landed: 49100,
      projected: { taxable: 98200, rate: 500, rsp: 103110 },
      current: { rsp: 129900, taxable: 123714, marginBp: 6031 },
    });
    const jo = await ok({
      action: 'jobOrder',
      unit,
      site: wh,
      jobber,
      item: shirt,
      date: '2026-12-02',
      pieces: 20,
    });
    expect(jo.requirement).toEqual({ [fabric]: 31500, [button]: 160000 });
    await refused(
      {
        action: 'jobIssue',
        job: jo.id,
        date: '2026-12-02',
        lines: [{ material: fabric, qty: 32000 }],
      },
      'ISSUE_EXCEEDS_REQUIREMENT',
    );
    expect(
      (
        await ok({
          action: 'jobIssue',
          job: jo.id,
          date: '2026-12-02',
          lines: [
            { material: fabric, qty: 31500 },
            { material: button, qty: 160000 },
          ],
        })
      ).value,
    ).toBe(662000);

    // Ten shirts back: half the material plus ₹150 a piece of stitching.
    expect(
      await ok({
        action: 'jobReceive',
        job: jo.id,
        date: '2026-12-10',
        pieces: 10,
      }),
    ).toMatchObject({ material: 331000, charges: 150000, perPiece: 48100 });
    const cancel = await ok({
      action: 'jobCancel',
      job: jo.id,
      version: 2,
      date: '2026-12-11',
      pieces: 5,
    });
    expect(cancel.materialToReturn).toEqual({
      [fabric]: 7875,
      [button]: 40000,
    });
    expect(
      (
        await ok({
          action: 'jobReturn',
          job: jo.id,
          date: '2026-12-11',
          lines: [
            { material: fabric, qty: 7875 },
            { material: button, qty: 40000 },
          ],
        })
      ).value,
    ).toBe(165500);
    await refused(
      { action: 'jobReceive', job: jo.id, date: '2026-12-12', pieces: 6 },
      'RECEIPT_EXCEEDS_ORDER',
    );
    expect(
      (
        await ok({
          action: 'jobReceive',
          job: jo.id,
          date: '2026-12-12',
          pieces: 4,
        })
      ).material,
    ).toBe(132400);
    expect(
      (
        await ok({
          action: 'jobClose',
          job: jo.id,
          version: 4,
          date: '2026-12-13',
        })
      ).wastage,
    ).toBe(33100);
    await refused(
      { action: 'jobReceive', job: jo.id, date: '2026-12-13', pieces: 1 },
      'JOB_NOT_OPEN',
    );

    const tb = await ok({ action: 'trial' });
    const keyed = (await ok({ action: 'view' })).accounts as {
      id: string;
      systemKey: string;
    }[];
    const bal = (k: string) => {
      const a = (
        tb.accounts as { id: string; debit: string; credit: string }[]
      ).find((r) => r.id === keyed.find((x) => x.systemKey === k)?.id);
      return Number(a?.debit ?? 0) - Number(a?.credit ?? 0);
    };
    expect(bal('WIP_AT_JOBBER')).toBe(0);
    expect(bal('PRODUCTION_WASTAGE')).toBe(33100);
    const owed = await ok({ action: 'ledger', vendor: jobber });
    expect(Number(owed.lines.at(-1).balance)).toBe(-(150000 + 60000));
    await db.withTenant({ userId: me.id, orgId: shop }, async (tx) => {
      expect(
        (await tx.execute(sql`select * from erp_inventory_gap()`)).rows,
      ).toEqual([]);
      expect(
        (await tx.execute(sql`select * from erp_stock_mismatches()`)).rows,
      ).toEqual([]);
      expect(
        (
          await tx.execute(
            sql`select count(*)::int n from erp_outbox where processed_at is null`,
          )
        ).rows[0],
      ).toEqual({ n: 0 });
    });
  }, 90000);
  it('ERP retail: promotions, POS bills, exchange, refunds, negative stock and day end', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const owner = identity,
      headers = bearer(owner.sub);
    const me = accountViewSchema.parse((await bootstrap(headers)).json());
    const shop = (
      await app.inject({
        method: 'POST',
        url: '/v1/me/shop',
        headers,
        payload: {
          name: 'Kurta Ghar',
          kind: 'retailer',
          city: 'Pune',
          phone: '9876543210',
        },
      })
    ).json().id as string;
    const admin = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = admin;
    const staff = accountViewSchema.parse(
      (await bootstrap(bearer(admin.sub))).json(),
    );
    await postgres.provisionAdmin(platform.orgId, staff.id);
    await app.inject({
      method: 'POST',
      url: '/v1/me/console',
      headers: { ...bearer(admin.sub), 'idempotency-key': randomUUID() },
      payload: {
        action: 'grant',
        shop,
        feature: 'erp',
        end: new Date(Date.now() + 86400000).toISOString(),
        note: 'pilot',
      },
    });
    identity = owner;
    const erp = async (payload: Record<string, unknown>) => {
      const r = await app.inject({
        method: 'POST',
        url: `/v1/me/erp/${shop}`,
        headers,
        payload,
      });
      return { status: r.statusCode, body: r.json() };
    };
    const ok = async (payload: Record<string, unknown>) => {
      const r = await erp(payload);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    };
    const refused = async (payload: Record<string, unknown>, code: string) =>
      expect((await erp(payload)).body).toMatchObject({ code });

    const unit = (
      await ok({
        action: 'unit',
        code: 'MH',
        legalName: 'Kurta Ghar LLP',
        gstin: '27AAPFU0939F1ZV',
      })
    ).id;
    const mum = (
      await ok({
        action: 'site',
        unit,
        code: 'MUM1',
        name: 'Andheri',
        kind: 'store_coco',
        stateCode: '27',
        policy: {
          negativeStock: true,
          maxManualDiscountBp: 1000,
          roundTo: 'rupee',
          pettyCashHeads: ['Tea'],
          paymentModes: ['cash', 'card', 'upi'],
          dayEndRequired: true,
        },
      })
    ).id;
    const pun = (
      await ok({
        action: 'site',
        unit,
        code: 'PUN1',
        name: 'Kothrud',
        kind: 'store_fofo',
        stateCode: '27',
        policy: { dayEndRequired: false },
      })
    ).id;
    const wh = (
      await ok({
        action: 'site',
        unit,
        code: 'WH1',
        name: 'Bhiwandi',
        kind: 'warehouse',
        stateCode: '27',
      })
    ).id;
    for (const docType of ['grc', 'pos_bill', 'po'])
      await ok({
        action: 'series',
        unit,
        docType,
        fiscalYear: '2026-27',
        prefix: docType === 'grc' ? 'GR/' : docType === 'po' ? 'PO/' : 'MB/',
        width: 5,
      });
    const pointsReport = {
      action: 'report',
      kind: 'loyalty',
      unit,
      from: '2026-12-11',
      to: '2026-12-11',
    };
    expect((await ok(pointsReport)).rows).toMatchObject([
      { unit, code: 'MH', ledger: null, difference: null },
    ]);
    await refused({ ...pointsReport, from: '2026-12-12' }, 'INVALID_PERIOD');
    await refused({ ...pointsReport, to: undefined }, 'INVALID_PERIOD');
    await refused({ ...pointsReport, site: pun }, 'INVALID_SCOPE');
    const foreignUnit = randomUUID();
    await db.withTenant({ orgId: platform.orgId, userId: staff.id }, (tx) =>
      tx.execute(
        sql`insert into erp_org_unit(id,org_id,code,legal_name,state_code) values(${foreignUnit},${platform.orgId},'MH','Another shop','27')`,
      ),
    );
    const dashboard = { ...pointsReport, kind: 'dashboard' };
    expect((await ok(dashboard)).capital).toBeNull();
    await refused({ ...dashboard, unit: foreignUnit }, 'UNIT_NOT_FOUND');
    expect((await ok({ ...pointsReport, unit: foreignUnit })).rows).toEqual([]);
    expect(await ok({ action: 'financeSetup' })).toEqual({
      accounts: 31,
      posted: 0,
    });
    for (const [code, hsn, mrp] of [
      ['TEE', '6109', 99900],
      ['JEANS', '6203', 249900],
    ] as const)
      await ok({
        action: 'style',
        style: {
          code,
          name: code,
          hsn,
          sizes: ['M', 'L'],
          colours: ['Blue'],
          mrp,
          rsp: mrp,
          wsp: 50000,
        },
      });
    const items = [
      ...((await ok({ action: 'lookup', q: 'TEE' })).items as {
        id: string;
        sku: string;
      }[]),
      ...((await ok({ action: 'lookup', q: 'JEANS' })).items as {
        id: string;
        sku: string;
      }[]),
    ];
    const sku = (s: string) =>
      items.find((i) => i.sku.startsWith(s))?.id as string;
    const teeM = sku('TEE-M'),
      teeL = sku('TEE-L'),
      jeansM = sku('JEANS-M');
    const styles = (await ok({ action: 'styles' })).styles as {
      id: string;
      code: string;
    }[];
    const tee = styles.find((s) => s.code === 'TEE')?.id;
    const vendor = (
      await ok({
        action: 'vendor',
        code: 'LT',
        name: 'Local Tailor',
        stateCode: '27',
      })
    ).id;
    await ok({
      action: 'grc',
      unit,
      site: mum,
      vendor,
      date: '2026-12-09',
      lines: [
        { item: teeM, qty: 10000, rate: 30000 },
        { item: teeL, qty: 5000, rate: 30000 },
      ],
    });

    // Promotion in HQ test mode applies only to simulations.
    const promo = await ok({
      action: 'promotion',
      code: 'TEE2',
      name: 'Two tees 20% off',
      buyStyles: [tee],
      slabs: [{ min: 199800, percentBp: 2000 }],
      sites: [mum],
      startsOn: '2026-12-01',
      endsOn: '2026-12-31',
    });
    await refused(
      {
        action: 'promotion',
        code: 'BAD',
        name: 'Wrong place',
        buyStyles: [tee],
        slabs: [{ min: 0, percentBp: 500 }],
        sites: [wh],
        startsOn: '2026-12-01',
        endsOn: '2026-12-31',
      },
      'NOT_A_STORE',
    );
    const cart = {
      site: mum,
      date: '2026-12-10',
      lines: [
        { item: teeM, qty: 2000 },
        { item: jeansM, qty: 1000 },
      ],
      manualBp: 500,
    };
    expect((await ok({ action: 'price', ...cart })).promoDiscount).toBe(0);
    expect(
      (await ok({ action: 'price', ...cart, includeTest: true })).promoDiscount,
    ).toBe(39960);
    await ok({
      action: 'promotion',
      id: promo.id,
      version: 1,
      code: 'TEE2',
      name: 'Two tees 20% off',
      buyStyles: [tee],
      slabs: [{ min: 199800, percentBp: 2000 }],
      sites: [mum],
      startsOn: '2026-12-01',
      endsOn: '2026-12-31',
      status: 'active',
    });
    const q = await ok({ action: 'price', ...cart });
    expect(q.promoDiscount).toBe(39960);
    expect(q.manualDiscount).toBe(20487);
    expect(q.payable % 100).toBe(0);

    // The counter needs an open day; then bills, tender checks and offline retries.
    const sale = {
      action: 'bill',
      ...cart,
      clientRef: 'counter1-0001',
      customerPhone: '9123456789',
      tenders: [
        { mode: 'cash', amount: q.payable - 100000 },
        { mode: 'upi', amount: 100000, reference: 'UTR123' },
      ],
      cashGiven: q.payable - 100000 + 5000,
    };
    expect((await erp(sale)).status).toBe(409);
    await refused(sale, 'DAY_NOT_OPEN');
    await ok({
      action: 'dayOpen',
      site: mum,
      date: '2026-12-10',
      openingFloat: 200000,
    });
    await refused({ ...sale, manualBp: 1500 }, 'MANUAL_DISCOUNT_ABOVE_LIMIT');
    await refused(
      { ...sale, tenders: [{ mode: 'cash', amount: 100 }] },
      'TENDER_MISMATCH',
    );
    await refused(
      { ...sale, tenders: [{ mode: 'wallet', amount: q.payable }] },
      'PAYMENT_MODE_NOT_ALLOWED',
    );
    const b1 = await ok(sale);
    expect(b1).toMatchObject({ payable: q.payable, change: 5000, deficits: 1 });
    expect(b1.cgst).toBe(b1.sgst);
    expect(await ok(sale)).toMatchObject({ id: b1.id, repeated: true });

    // Exchange at another store: same tee, other size, at exactly what was paid.
    const found = (await ok({ action: 'findBill', q: b1.no })).bills[0];
    const teeLine = found.lines.find((l: { item: string }) => l.item === teeM);
    const exchange = {
      action: 'bill',
      site: pun,
      date: '2026-12-10',
      clientRef: 'counter2-0001',
      reason: 'Size exchange',
      returns: [{ line: teeLine.id, qty: 1000 }],
      lines: [{ item: teeL, qty: 1000, parityOf: teeLine.id }],
    };
    await refused({ ...exchange, reason: undefined }, 'RETURN_REASON_REQUIRED');
    await refused(
      {
        ...exchange,
        lines: [{ item: jeansM, qty: 1000, parityOf: teeLine.id }],
      },
      'PARITY_DIFFERENT_ARTICLE',
    );
    await refused(
      { ...exchange, returns: [{ line: teeLine.id, qty: 3000 }] },
      'RETURN_EXCEEDS_SOLD',
    );
    // PUN1 has no stock of the L tee and does not allow negative stock.
    await refused(exchange, 'INSUFFICIENT_STOCK');
    await ok({
      action: 'grc',
      unit,
      site: pun,
      vendor,
      date: '2026-12-10',
      lines: [{ item: teeL, qty: 2000, rate: 31000 }],
    });
    const ex = await ok(exchange);
    expect(ex.payable).toBe(0);
    expect(ex.net).toBe(0);

    // Refund the other tee at the first store: the line now nets to exactly zero.
    const due = await ok({
      action: 'price',
      site: mum,
      date: '2026-12-10',
      returns: [{ line: teeLine.id, qty: 1000 }],
    });
    expect(due.payable).toBeLessThan(0);
    const refund = await ok({
      action: 'bill',
      site: mum,
      date: '2026-12-10',
      clientRef: 'counter1-0002',
      reason: 'Did not like',
      returns: [{ line: teeLine.id, qty: 1000 }],
      tenders: [{ mode: 'cash', amount: due.payable }],
    });
    expect(refund.payable).toBe(due.payable);
    const back = (
      await ok({ action: 'findBill', q: b1.no })
    ).bills[0].lines.find((l: { item: string }) => l.item === teeM);
    expect(refund.payable).toBeLessThan(0);
    expect(back.returned).toBe(2000);
    await refused(
      {
        action: 'bill',
        site: mum,
        date: '2026-12-10',
        clientRef: 'counter1-0004',
        reason: 'Again',
        returns: [{ line: teeLine.id, qty: 1000 }],
      },
      'RETURN_EXCEEDS_SOLD',
    );

    // Jeans sold without stock are costed by the next receipt at that store.
    await ok({
      action: 'grc',
      unit,
      site: mum,
      vendor,
      date: '2026-12-10',
      lines: [{ item: jeansM, qty: 2000, rate: 120000 }],
    });
    const book = (await ok({ action: 'stock', site: mum, q: 'JEANS' }))
      .stock as { qty: string | number }[];
    expect(book.reduce((a, r) => a + Number(r.qty), 0)).toBe(1000);

    // Gift voucher sold for cash, redeemed on a later bill; refunds never go
    // onto a voucher; an expired or short voucher is refused.
    const gv = await ok({
      action: 'voucherSell',
      site: mum,
      value: 50000,
      mode: 'cash',
    });
    expect(gv.code).toMatch(/^GV[A-Z0-9]{10}$/);
    const small = await ok({
      action: 'price',
      site: mum,
      date: '2026-12-10',
      lines: [{ item: teeL, qty: 1000 }],
    });
    await refused(
      {
        action: 'bill',
        site: mum,
        date: '2026-12-10',
        clientRef: 'counter1-gv-1',
        lines: [{ item: teeL, qty: 1000 }],
        tenders: [
          { mode: 'gift_voucher', amount: small.payable, reference: gv.code },
        ],
      },
      'PAYMENT_MODE_NOT_ALLOWED',
    );
    await ok({
      action: 'site',
      id: mum,
      version: 1,
      unit,
      code: 'MUM1',
      name: 'Andheri',
      kind: 'store_coco',
      stateCode: '27',
      policy: {
        negativeStock: true,
        maxManualDiscountBp: 1000,
        roundTo: 'rupee',
        pettyCashHeads: ['Tea'],
        paymentModes: ['cash', 'card', 'upi', 'gift_voucher'],
        dayEndRequired: true,
      },
    });
    await refused(
      {
        action: 'bill',
        site: mum,
        date: '2026-12-10',
        clientRef: 'counter1-gv-1',
        lines: [{ item: teeL, qty: 1000 }],
        tenders: [
          {
            mode: 'gift_voucher',
            amount: small.payable,
            reference: 'GVAAAAAAAAAA',
          },
        ],
      },
      'VOUCHER_NOT_FOUND',
    );
    await refused(
      {
        action: 'bill',
        site: mum,
        date: '2026-12-10',
        clientRef: 'counter1-gv-1',
        lines: [{ item: teeL, qty: 1000 }],
        tenders: [
          { mode: 'gift_voucher', amount: small.payable, reference: gv.code },
        ],
      },
      'VOUCHER_BALANCE_LOW',
    );
    await ok({
      action: 'bill',
      site: mum,
      date: '2026-12-10',
      clientRef: 'counter1-gv-2',
      lines: [{ item: teeL, qty: 1000 }],
      tenders: [
        {
          mode: 'gift_voucher',
          amount: 50000,
          reference: gv.code.toLowerCase(),
        },
        { mode: 'cash', amount: small.payable - 50000 },
      ],
    });
    expect(await ok({ action: 'voucher', code: gv.code })).toMatchObject({
      value: '50000',
      balance: '0',
    });

    // Store access: a cashier given only Pune cannot bill in Mumbai.
    const cashier = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = cashier;
    const cashierView = accountViewSchema.parse(
      (await bootstrap(bearer(cashier.sub))).json(),
    );
    identity = owner;
    await postgres.addShopMember(shop, cashierView.id, 'member');
    const team = (await ok({ action: 'staff' })).staff as {
      id: string;
      role: string;
    }[];
    expect(team.find((m) => m.id === cashierView.id)?.role).toBe('member');
    await ok({ action: 'siteAccess', user: cashierView.id, sites: [pun] });
    identity = cashier;
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/me/erp/' + shop,
          headers: bearer(cashier.sub),
          payload: { action: 'shopLinks' },
        })
      ).statusCode,
    ).toBe(403);
    const asCashier = await app.inject({
      method: 'POST',
      url: `/v1/me/erp/${shop}`,
      headers: bearer(cashier.sub),
      payload: {
        action: 'price',
        site: mum,
        date: '2026-12-10',
        lines: [{ item: teeL, qty: 1000 }],
      },
    });
    expect(asCashier.json()).toMatchObject({ code: 'STORE_NOT_ALLOWED' });
    const inPune = await app.inject({
      method: 'POST',
      url: `/v1/me/erp/${shop}`,
      headers: bearer(cashier.sub),
      payload: {
        action: 'price',
        site: pun,
        date: '2026-12-10',
        lines: [{ item: teeL, qty: 1000 }],
      },
    });
    expect(inPune.statusCode).toBe(200);
    const promoAsCashier = await app.inject({
      method: 'POST',
      url: `/v1/me/erp/${shop}`,
      headers: bearer(cashier.sub),
      payload: {
        action: 'siteAccess',
        user: cashierView.id,
        sites: [mum, pun],
      },
    });
    expect(promoAsCashier.statusCode).toBe(403);
    // Item import, even a dry run, is owner/admin only.
    const importAsCashier = await app.inject({
      method: 'POST',
      url: `/v1/me/erp/${shop}`,
      headers: bearer(cashier.sub),
      payload: {
        action: 'importItems',
        dryRun: true,
        rows: [{ styleCode: 'X1', size: 'M', colour: 'Red', mrp: '10' }],
      },
    });
    expect(importAsCashier.statusCode).toBe(403);
    // Cashiers read what the counter needs, never the books or the staff list.
    for (const [payload, status] of [
      [pointsReport, 403],
      [dashboard, 403],
      [{ action: 'restock', leadDays: 7 }, 403],
      [{ action: 'trial' }, 403],
      [{ action: 'settlements' }, 403],
      [{ action: 'shopperRequests' }, 403],
      [{ action: 'shopperExport', phone: '9876543210' }, 403],
      [{ action: 'breaches' }, 403],
      [
        { action: 'salespersonSales', from: '2026-12-01', to: '2026-12-31' },
        403,
      ],
      [{ action: 'salespeople' }, 200],
      [{ action: 'staff' }, 403],
      [{ action: 'purchaseBills' }, 403],
      [{ action: 'lookup', q: 'TEE' }, 200],
      [{ action: 'bills', site: mum, date: '2026-12-10' }, 403],
      [{ action: 'day', site: mum }, 403],
      [{ action: 'bills', site: pun, date: '2026-12-10' }, 200],
    ] as const) {
      const r = await app.inject({
        method: 'POST',
        url: `/v1/me/erp/${shop}`,
        headers: bearer(cashier.sub),
        payload,
      });
      expect([payload.action, r.statusCode]).toEqual([payload.action, status]);
    }
    identity = owner;

    // Petty cash and day end with a ₹1 shortage.
    await refused(
      { action: 'pettyCash', site: mum, head: 'Parking', amount: 5000 },
      'PETTY_HEAD_UNKNOWN',
    );
    await ok({ action: 'pettyCash', site: mum, head: 'Tea', amount: 5000 });
    const rep = await ok({ action: 'day', site: mum });
    const expected =
      200000 +
      (q.payable - 100000) +
      refund.payable -
      5000 +
      50000 +
      (small.payable - 50000);
    expect(rep.expected).toBe(expected);
    expect(rep.totals.bills).toBe(3);
    await refused(
      {
        action: 'dayClose',
        site: mum,
        counted: expected,
        deposited: expected,
        floatRetained: 100,
      },
      'COUNT_MISMATCH',
    );
    await refused(
      {
        action: 'dayClose',
        site: mum,
        counted: expected - 100,
        deposited: expected - 100 - 200000,
        floatRetained: 200000,
      },
      'VARIANCE_NOTE_REQUIRED',
    );
    expect(
      await ok({
        action: 'dayClose',
        site: mum,
        counted: expected - 100,
        deposited: expected - 100 - 200000,
        floatRetained: 200000,
        note: 'Short by one rupee',
      }),
    ).toMatchObject({ expected, variance: -100 });
    await refused({ ...sale, clientRef: 'counter1-0009' }, 'DAY_NOT_OPEN');
    await refused(
      {
        action: 'dayOpen',
        site: mum,
        date: '2026-12-10',
        openingFloat: 200000,
      },
      'DAY_ALREADY_CLOSED',
    );

    // Books: balanced, inventory equals the stock book, output GST split evenly.
    const tb = await ok({ action: 'trial' });
    const keyed = (await ok({ action: 'view' })).accounts as {
      id: string;
      systemKey: string;
    }[];
    const bal = (k: string) => {
      const id = keyed.find((a) => a.systemKey === k)?.id;
      const a = (
        tb.accounts as { id: string; debit: string; credit: string }[]
      ).find((r) => r.id === id);
      return Number(a?.debit ?? 0) - Number(a?.credit ?? 0);
    };
    expect(bal('GST_OUT_CGST')).toBe(bal('GST_OUT_SGST'));
    expect(bal('CASH_SHORT_EXCESS')).toBe(100);
    expect(bal('PETTY_CASH')).toBe(5000);
    expect(bal('CARD_UPI_CLEARING')).toBe(100000);
    // The float kept in the drawer at close is cash in hand.
    expect(bal('CASH')).toBe(
      expected - 100 - (expected - 100 - 200000) - 200000 + 200000,
    );
    expect(bal('COGS')).toBe(31000 + 120000 + 30000); // tees sold and fully returned net to zero; the exchanged L tee, the jeans and the voucher-paid L tee remain
    // Restock suggestions from these sales, as of a fixed date.
    const restock = await ok({
      action: 'restock',
      windowDays: 14,
      coverDays: 180,
      asOf: '2026-12-20',
    });
    // Mumbai sold one M tee in the fortnight; Pune's unsold one moves
    // there first (no warehouse holds any), and the rest is bought.
    expect(
      (
        restock.suggestions as {
          sku: string;
          toCode: string;
          fromCode: string | null;
          qty: number;
        }[]
      ).map((s) => [s.sku, s.toCode, s.fromCode, s.qty]),
    ).toEqual([
      ['JEANS-M-BLUE', 'MUM1', null, 12000],
      ['TEE-L-BLUE', 'PUN1', null, 12000],
      ['TEE-L-BLUE', 'MUM1', null, 9000],
      ['TEE-M-BLUE', 'MUM1', 'PUN1', 1000],
      ['TEE-M-BLUE', 'MUM1', null, 3000],
    ]);
    // First TEE-M delivery was 9 December. Carry it through the 20th.
    await db.withTenant({ userId: me.id, orgId: shop }, async (tx) => {
      const context = { tx, user: me.id, org: shop, role: 'owner' };
      const observed = await stockPlan(context, {
        leadDays: 0,
        action: 'restock',
        windowDays: 14,
        coverDays: 180,
        asOf: '2026-12-20',
        adjustForStockouts: true,
        site: mum,
      });
      expect(observed.forecasts).toContainEqual(
        expect.objectContaining({
          sku: 'TEE-M-BLUE',
          site: mum,
          availableDays: 12,
          rateDays: 12,
          size: 'M',
          calendarTarget: 13000,
          target: 15000,
        }),
      );
      const carry = await stockPlan(context, {
        leadDays: 0,
        action: 'restock',
        windowDays: 7,
        coverDays: 14,
        asOf: '2026-12-16',
        adjustForStockouts: true,
        site: mum,
      });
      expect(carry.forecasts).toContainEqual(
        expect.objectContaining({
          sku: 'TEE-L-BLUE',
          availableDays: 7,
          rateDays: 7,
        }),
      );
    });
    expect(restock.idle).toMatchObject([
      { code: 'PUN1', sku: 'TEE-M-BLUE', qty: 1000, value: 30000 },
    ]);
    expect(
      (await ok({ action: 'restock', asOf: '2026-12-20', site: pun }))
        .suggestions,
    ).toEqual([]);

    // Loyalty points: 10 points per ₹100, ₹1 a point, 30 days, at least 10
    // points a time and at most half a bill. Earned on what is paid other than
    // with points, used as a tender, given back and taken back on a return,
    // and closed when they expire, with the books owing exactly what is left.
    const phone = '9812345678';
    await refused(
      {
        action: 'loyaltyRule',
        from: '2026-12-01',
        pointsPer100: 10,
        pointValue: 0,
        expiryDays: 30,
      },
      'INVALID_REQUEST',
    );
    await ok({
      action: 'loyaltyRule',
      from: '2026-12-01',
      pointsPer100: 10,
      pointValue: 100,
      expiryDays: 31,
      minRedeem: 10,
      maxRedeemBp: 5000,
    });
    await ok({
      action: 'grc',
      unit,
      site: pun,
      vendor,
      date: '2026-12-11',
      lines: [{ item: teeL, qty: 3000, rate: 31000 }],
    });
    const one = await ok({
      action: 'price',
      site: pun,
      date: '2026-12-11',
      lines: [{ item: teeL, qty: 1000 }],
    });
    const earn1 = Math.floor((one.payable * 10) / 10000);
    const p1 = await ok({
      action: 'bill',
      site: pun,
      date: '2026-12-11',
      clientRef: 'loyalty-0001',
      customerPhone: phone,
      lines: [{ item: teeL, qty: 1000 }],
      tenders: [{ mode: 'card', amount: one.payable }],
    });
    expect(p1.points).toMatchObject({ earned: earn1, balance: earn1 });
    const card = await ok({
      action: 'loyalty',
      site: pun,
      phone,
      payable: one.payable,
      date: '2026-12-11',
    });
    expect(card.expiringSoon).toBe(0);
    const nextDay = await ok({
      action: 'loyalty',
      site: pun,
      phone,
      date: '2026-12-12',
    });
    expect(nextDay.expiringSoon).toBe(earn1);
    const use = Math.min(earn1, Math.floor(one.payable / 2 / 100));
    expect(card).toMatchObject({
      points: earn1,
      value: earn1 * 100,
      max: { points: use, amount: use * 100 },
    });
    const second = {
      action: 'bill',
      site: pun,
      date: '2026-12-11',
      clientRef: 'loyalty-0002',
      customerPhone: phone,
      lines: [{ item: teeL, qty: 1000 }],
      tenders: [
        { mode: 'loyalty', amount: use * 100 },
        { mode: 'card', amount: one.payable - use * 100 },
      ],
    };
    await refused(
      { ...second, customerPhone: undefined },
      'LOYALTY_NEEDS_CUSTOMER',
    );
    await refused(
      {
        ...second,
        tenders: [
          { mode: 'loyalty', amount: 1050 },
          { mode: 'card', amount: one.payable - 1050 },
        ],
      },
      'POINTS_AMOUNT_NOT_EXACT',
    );
    await refused(
      {
        ...second,
        tenders: [
          { mode: 'loyalty', amount: 500 },
          { mode: 'card', amount: one.payable - 500 },
        ],
      },
      'POINTS_BELOW_MINIMUM',
    );
    const p2 = await ok(second);
    const earn2 = Math.floor(((one.payable - use * 100) * 10) / 10000);
    expect(p2.points).toMatchObject({
      redeemed: use,
      earned: earn2,
      balance: earn1 - use + earn2,
    });

    // The second bill comes back: points it paid go back as points, and the
    // points it earned are taken back.
    const p2Line = (await ok({ action: 'findBill', q: p2.no })).bills[0]
      .lines[0];
    const back2 = await ok({
      action: 'price',
      site: pun,
      date: '2026-12-11',
      returns: [{ line: p2Line.id, qty: 1000 }],
    });
    const returnBill = {
      action: 'bill',
      site: pun,
      date: '2026-12-11',
      clientRef: 'loyalty-0003',
      customerPhone: phone,
      reason: 'Did not fit',
      returns: [{ line: p2Line.id, qty: 1000 }],
      tenders: [
        { mode: 'loyalty', amount: -use * 100 - 100 },
        { mode: 'card', amount: back2.payable + use * 100 + 100 },
      ],
    };
    await refused(returnBill, 'LOYALTY_REFUND_OVER_PAID');
    await refused(
      { ...returnBill, customerPhone: '9800000000' },
      'LOYALTY_OTHER_CUSTOMER',
    );
    const r2 = await ok({
      ...returnBill,
      tenders: [
        { mode: 'loyalty', amount: -use * 100 },
        { mode: 'card', amount: back2.payable + use * 100 },
      ],
    });
    expect(r2.points).toMatchObject({
      refunded: use,
      reversed: earn2,
      notRecovered: 0,
      balance: earn1,
    });

    // A month later the points have expired; the books owe nothing.
    const program = await ok({ action: 'loyaltyProgram' });
    expect(program.current).toMatchObject({
      pointsPer100: 10,
      pointValue: 100,
    });
    const expired = await ok({ action: 'loyaltyExpire', asOf: '2027-01-31' });
    expect(expired).toMatchObject({ points: earn1, value: earn1 * 100 });
    expect(
      await ok({ action: 'loyaltyExpire', asOf: '2027-01-31' }),
    ).toMatchObject({ lots: 0, points: 0 });
    // Earlier reports retain the obligation until expiry is actually posted.
    const december = await ok(pointsReport);
    expect(JSON.stringify(december)).not.toContain(phone);
    expect(december.rows).toMatchObject([
      {
        unit,
        code: 'MH',
        opening: { points: 0, value: 0 },
        earn: { points: earn1 + earn2 },
        redeem: { points: -use },
        refund: { points: use },
        reverse: { points: -earn2 },
        expire: { points: 0 },
        closing: { points: earn1, value: earn1 * 100 },
        ledger: earn1 * 100,
        difference: 0,
      },
    ]);
    const january = await ok({
      ...pointsReport,
      unit: undefined,
      from: '2027-01-01',
      to: '2027-01-31',
    });
    expect(january.rows).toMatchObject([
      {
        unit,
        opening: { points: earn1, value: earn1 * 100 },
        expire: { points: -earn1, value: -earn1 * 100 },
        closing: { points: 0, value: 0 },
        ledger: 0,
        difference: 0,
      },
    ]);
    // The original points are usable through January 11. A later expiry
    // run cannot change historical balances or the remaining validity.
    for (const [to, bucket] of [
      ['2026-12-11', 'later'],
      ['2026-12-12', 'soon'],
      ['2027-01-11', 'soon'],
      ['2027-01-12', 'overdue'],
    ] as const) {
      const snapshot = await ok({ ...pointsReport, to });
      expect(snapshot.rows[0].expiry[bucket]).toEqual({
        points: earn1,
        value: earn1 * 100,
      });
    }
    expect(january.rows[0].expiry.overdue).toEqual({ points: 0, value: 0 });
    const tbPoints = await ok({ action: 'trial' });
    const pointsBal = (k: string) => {
      const id = keyed.find((a) => a.systemKey === k)?.id;
      const a = (
        tbPoints.accounts as { id: string; debit: string; credit: string }[]
      ).find((r) => r.id === id);
      return Number(a?.debit ?? 0) - Number(a?.credit ?? 0);
    };
    // Everything earned was either taken back or expired, so the books owe
    // nothing and the cost nets to zero.
    expect(pointsBal('LOYALTY_POINTS')).toBe(0);
    expect(pointsBal('LOYALTY_EXPENSE')).toBe(0);
    const kinds = (
      await ok({ action: 'loyalty', site: pun, phone, date: '2027-01-31' })
    ).history.map((h: { kind: string }) => h.kind) as string[];
    expect(kinds[0]).toBe('expire');
    expect([...new Set(kinds)].sort()).toEqual([
      'earn',
      'expire',
      'redeem',
      'refund',
      'reverse',
    ]);
    await db.withTenant({ userId: me.id, orgId: shop }, async (tx) => {
      expect(
        (await tx.execute(sql`select * from erp_inventory_gap()`)).rows,
      ).toEqual([]);
      expect(
        (await tx.execute(sql`select * from erp_stock_mismatches()`)).rows,
      ).toEqual([]);
      expect(
        (
          await tx.execute(
            sql`select count(*)::int n from erp_outbox where processed_at is null`,
          )
        ).rows[0],
      ).toEqual({ n: 0 });
      expect(
        (
          await tx.execute(
            sql`select qty_left::int left,cost_settled::int cost from erp_stock_deficit`,
          )
        ).rows,
      ).toEqual([{ left: 0, cost: 120000 }]);
    });
    await expect(
      db.withTenant({ userId: me.id, orgId: shop }, (tx) =>
        tx.execute(sql`update erp_bill set payable=0`),
      ),
    ).rejects.toThrow();
    const other = await ok({
      action: 'unit',
      code: 'KA',
      legalName: 'Other entity',
      stateCode: '29',
    });
    expect((await ok({ ...dashboard, unit: other.id })).current.sales).toBe(0);
    expect((await ok(dashboard)).current.sales).toBeGreaterThan(0);
    const all = await ok({ ...pointsReport, unit: undefined });
    expect(all.rows).toMatchObject([
      { unit: other.id, closing: { points: 0, value: 0 }, ledger: 0 },
      {
        unit,
        closing: { points: earn1, value: earn1 * 100 },
        ledger: earn1 * 100,
      },
    ]);

    const planning = {
      action: 'restock',
      asOf: '2026-12-20',
      windowDays: 14,
      coverDays: 180,
      leadDays: 0,
      site: mum,
      unit,
    };
    expect((await erp({ ...planning, leadDays: 91 })).status).toBe(400);
    const listPrice = {
      action: 'vendorPrice',
      vendor,
      target: { item: jeansM },
      rate: 120000,
      from: '2026-12-01',
    };
    await ok(listPrice);
    await ok({ ...listPrice, from: '2027-01-01', rate: 50000 });
    const order = await ok({
      action: 'po',
      unit,
      site: mum,
      vendor,
      date: '2026-12-12',
      lines: [{ item: jeansM, qty: 5000 }],
    });
    const poLine = (await ok({ action: 'documents', kind: 'po' })).documents[0]
      .lines[0].id;
    const checkOrder = async (onHand: number, onOrder: number, buy: number) => {
      const plan = await ok(planning);
      expect(plan.forecasts).toContainEqual(
        expect.objectContaining({
          site: mum,
          item: jeansM,
          onHand,
          onOrder,
          buy,
        }),
      );
      expect(plan.groups).toContainEqual(
        expect.objectContaining({ unit, code: 'LT', total: buy * 120 }),
      );
      expect(plan.estimated).toBe(buy * 120);
      expect(plan.unpriced).toBeGreaterThan(0);
    };
    await checkOrder(1000, 0, 12000);
    await ok({ action: 'approve', po: order.id, version: 1 });
    await checkOrder(1000, 5000, 7000);
    for (const qty of [2000, 3000]) {
      await ok({
        action: 'grc',
        unit,
        site: mum,
        vendor,
        po: order.id,
        date: '2026-12-15',
        lines: [{ item: jeansM, qty, poLine }],
      });
      await checkOrder(
        qty === 2000 ? 3000 : 6000,
        qty === 2000 ? 3000 : 0,
        7000,
      );
    }
    expect(
      (await ok({ ...planning, unit: other.id, site: undefined })).groups,
    ).toEqual([]);
    expect(
      (await ok({ ...planning, unit: foreignUnit, site: undefined })).forecasts,
    ).toEqual([]);
    await db.withTenant({ orgId: shop, userId: me.id }, (tx) =>
      tx.execute(sql`update erp_vendor set active=false where id=${vendor}`),
    );
    expect((await ok(planning)).estimated).toBe(0);

    // This test makes more requests than the per-minute limit allows; move
    // the clock on a minute at a time so each part runs in a fresh window.
    const realNow = Date.now.bind(Date);
    let skipped = 0;
    const nextMinute = vi
      .spyOn(Date, 'now')
      .mockImplementation(() => realNow() + skipped);
    const freshMinute = () => {
      skipped += 60_000;
    };
    freshMinute();

    const date = '2027-02-01';
    await ok({
      action: 'loyaltyRule',
      from: date,
      pointsPer100: 10,
      pointValue: 50,
      expiryDays: 0,
      minRedeem: 10,
      maxRedeemBp: 5000,
    });
    const lines = [{ item: teeL, qty: 1000 }];
    const price = await ok({ action: 'price', site: pun, date, lines });
    const lifetime = await ok({
      action: 'bill',
      site: pun,
      date,
      lines,
      customerPhone: phone,
      clientRef: 'loyalty-no-expiry',
      tenders: [{ mode: 'card', amount: price.payable }],
    });
    const february = await ok({ ...pointsReport, from: date, to: date });
    const points = lifetime.points.earned;
    expect(points).toBeGreaterThan(0);
    expect(february.rows).toMatchObject([
      {
        unit,
        expiry: { never: { points, value: points * 50 } },
        difference: 0,
      },
    ]);

    // Store customer profiles: the loyalty shopper has three sale bills and
    // one return, so is regular; the counter's first shopper bought once.
    const profiles = await ok({ action: 'shoppers', asOf: date });
    const mine = profiles.shoppers.find(
      (s: { phone: string }) => s.phone === phone,
    );
    expect(mine).toMatchObject({
      bills: 3,
      returns: 1,
      spend: one.payable * 2 + back2.payable + price.payable,
      first: '2026-12-11',
      last: date,
      group: 'regular',
      points,
      store: 'PUN1',
    });
    expect(
      profiles.shoppers.find(
        (s: { phone: string }) => s.phone === '9123456789',
      ),
    ).toMatchObject({ group: 'occasional', returns: 0 });
    expect(profiles.summary.shoppers).toBe(profiles.shoppers.length);
    expect(
      (await ok({ action: 'shoppers', asOf: date, group: 'regular' })).shoppers,
    ).toMatchObject([{ phone }]);
    expect(
      (await ok({ action: 'shoppers', asOf: date, q: '98123' })).matched,
    ).toBe(1);
    // A year later both have lapsed.
    expect(
      (await ok({ action: 'shoppers', asOf: '2028-02-01' })).summary,
    ).toMatchObject({ lapsed: profiles.summary.shoppers });
    const one1 = await ok({ action: 'shopper', phone });
    expect(one1.bills).toHaveLength(4);
    expect(one1.points).toMatchObject([{ points, value: points * 50 }]);

    // Another minute for consent, erasure and offline counters.
    freshMinute();
    // Consent: nobody has agreed yet, so the campaign list is empty; a yes
    // and then a no leave the shopper out again.
    expect(
      (await ok({ action: 'shoppers', asOf: date, consented: true })).matched,
    ).toBe(0);
    await refused(
      {
        action: 'bill',
        site: pun,
        date,
        lines,
        clientRef: 'consent-no-phone',
        marketingConsent: true,
        tenders: [{ mode: 'card', amount: price.payable }],
      },
      'CONSENT_NEEDS_CUSTOMER',
    );
    await ok({ action: 'shopperConsent', phone, granted: true, site: pun });
    expect(
      (await ok({ action: 'shoppers', asOf: date, consented: true })).shoppers,
    ).toMatchObject([{ phone, consent: true }]);
    await ok({ action: 'shopperConsent', phone, granted: false });
    expect(
      (await ok({ action: 'shoppers', asOf: date, consented: true })).matched,
    ).toBe(0);
    expect(
      (await ok({ action: 'shopper', phone })).consent.map(
        (k: { granted: boolean; source: string }) => [k.granted, k.source],
      ),
    ).toEqual([
      [false, 'office'],
      [true, 'office'],
    ]);

    // Erasure: the number leaves every bill and the points close; GST
    // amounts stay and the books owe nothing for this shopper.
    await refused(
      {
        action: 'shopperErase',
        phone,
        confirm: '9800000000',
        reason: 'Customer asked by email',
      },
      'CONFIRM_DOES_NOT_MATCH',
    );
    const erased = await ok({
      action: 'shopperErase',
      phone,
      confirm: phone,
      reason: 'Customer asked by email',
    });
    expect(erased).toMatchObject({ bills: 4, points, value: points * 50 });
    expect(
      (await ok({ action: 'shoppers', asOf: date, q: phone })).matched,
    ).toBe(0);
    expect((await ok({ action: 'shopper', phone })).bills).toHaveLength(0);
    expect(
      (await ok({ action: 'findBill', q: lifetime.no })).bills[0].phone,
    ).toBeNull();
    const after = await ok({ ...pointsReport, from: date, to: date });
    expect(after.rows[0]).toMatchObject({ difference: 0 });
    await db.withTenant({ userId: me.id, orgId: shop }, async (tx) => {
      expect(
        (
          await tx.execute(
            sql`select count(*)::int n from erp_loyalty_lot where phone=${phone}`,
          )
        ).rows[0],
      ).toEqual({ n: 0 });
      expect(
        (
          await tx.execute(
            sql`select count(*)::int n from erp_shopper_consent where phone=${phone}`,
          )
        ).rows[0],
      ).toEqual({ n: 0 });
    });

    // Offline counters: each counter numbers its own bills, a device keeps a
    // copy of items and offers, and a bill made offline is kept as printed
    // with flags for what changed.
    const c1 = await ok({ action: 'counterSave', site: mum, code: 'C1' });
    expect(c1).toMatchObject({ code: 'C1', prefix: 'MUM1C1' });
    await refused(
      { action: 'counterSave', site: mum, code: 'C1' },
      'COUNTER_CODE_TAKEN',
    );
    await refused(
      { action: 'counterSave', site: pun, code: 'C2', prefix: 'MUM1C1' },
      'COUNTER_PREFIX_TAKEN',
    );
    const c2 = await ok({ action: 'counterSave', site: pun, code: 'C2' });
    const d1 = randomUUID(),
      d2 = randomUUID();
    expect(
      await ok({ action: 'counterClaim', counter: c1.id, device: d1 }),
    ).toMatchObject({ prefix: 'MUM1C1', used: [] });
    await refused(
      { action: 'counterClaim', counter: c1.id, device: d2 },
      'COUNTER_IN_USE',
    );
    await ok({ action: 'counterClaim', counter: c2.id, device: d1 });
    const snap = await ok({ action: 'counterSnapshot', site: mum });
    expect(snap.policy).toMatchObject({ roundTo: 'rupee' });
    expect(snap.store).toMatchObject({
      code: 'MUM1',
      gstin: '27AAPFU0939F1ZV',
    });
    const snapItem = (id: string) =>
      (
        snap.items as {
          id: string;
          article: string;
          hsn: string;
          mrp: number;
          rsp: number;
        }[]
      ).find((i) => i.id === id) as {
        article: string;
        hsn: string;
        mrp: number;
        rsp: number;
      };
    const offDate = '2026-12-10';
    const offers = promotionsOn(snap.promotions as StoredPromotion[], offDate);
    expect(offers.map((o) => o.id)).toEqual([promo.id]);
    const offline = (
      seq: number,
      lines: { item: string; qty: number; price?: number }[],
      site = mum,
      counter = c1.id as string,
      device = d1,
    ) => {
      const input = lines.map((l, i) => {
        const it = snapItem(l.item);
        return {
          id: String(i),
          article: it.article,
          hsn: it.hsn,
          mrp: it.mrp,
          price: l.price ?? it.rsp,
          qty: l.qty,
        };
      });
      const priced = priceCounterBill(input, {
        date: offDate,
        promotions: site === mum ? offers : [],
        manualBp: 0,
        maxManualBp: 1000,
        roundTo: 'rupee',
      });
      return {
        action: 'bill',
        site,
        date: offDate,
        clientRef: `offline-${counter.slice(-12)}-${seq}`,
        lines: lines.map(({ item, qty }) => ({ item, qty })),
        tenders: [{ mode: 'upi', amount: priced.payable }],
        offline: {
          counter,
          device,
          seq,
          at: new Date().toISOString(),
          printedPayable: priced.payable,
          roundTo: 'rupee',
          maxManualBp: 1000,
          promotions: site === mum ? offers.map((o) => o.id) : [],
          lines: input.map((l) => ({ price: l.price, mrp: l.mrp })),
        },
      };
    };
    const first = offline(1, [{ item: teeM, qty: 2000 }]);
    const posted = await ok(first);
    // The day for that date was closed before the bill reached the server.
    expect(posted).toMatchObject({
      no: 'MUM1C1/26/000001',
      flags: ['DAY_CLOSED'],
    });
    expect(posted.promoDiscount).toBeGreaterThan(0);
    expect(await ok(first)).toMatchObject({ repeated: true, id: posted.id });
    await refused(
      { ...first, clientRef: 'offline-again-0001' },
      'COUNTER_NUMBER_USED',
    );
    await refused(
      {
        ...first,
        clientRef: 'offline-wrong-0001',
        offline: { ...first.offline, seq: 9, printedPayable: 100 },
        tenders: [{ mode: 'upi', amount: 100 }],
      },
      'OFFLINE_TOTAL_MISMATCH',
    );
    await refused(
      {
        ...first,
        clientRef: 'offline-gv-0001',
        offline: { ...first.offline, seq: 9 },
        tenders: [
          {
            mode: 'gift_voucher',
            amount: first.offline.printedPayable,
            reference: 'X',
          },
        ],
      },
      'OFFLINE_NOT_SUPPORTED',
    );
    // A cheaper price than today's, sent from a device that lost the counter.
    const moved = await ok(
      offline(2, [{ item: teeL, qty: 1000, price: 89900 }], mum, c1.id, d2),
    );
    expect(moved.flags).toEqual([
      'DAY_CLOSED',
      'DEVICE_MOVED',
      'PRICE_CHANGED',
    ]);
    // Kothrud has no stock and does not allow selling below zero.
    const oversold = await ok(
      offline(1, [{ item: jeansM, qty: 1000 }], pun, c2.id),
    );
    expect(oversold).toMatchObject({
      no: 'PUN1C2/26/000001',
      flags: ['OVERSOLD'],
    });
    const list = (await ok({ action: 'counters', site: mum })).counters;
    expect(list).toMatchObject([
      { code: 'C1', prefix: 'MUM1C1', bills: 2, lastSeq: 2, gaps: [] },
    ]);
    expect(
      await ok({
        action: 'counterClaim',
        counter: c1.id,
        device: d2,
        force: true,
      }),
    ).toMatchObject({ used: [{ date: offDate, seq: 2 }] });
    const issues = await ok({
      action: 'counterIssues',
      site: mum,
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(issues.bills.map((b: { no: string }) => b.no)).toEqual([
      'MUM1C1/26/000002',
      'MUM1C1/26/000001',
    ]);
    const docs = (await ok({ action: 'gstr1', unit, month: '2026-12' })).docs;
    expect(docs).toContainEqual({
      kind: 'Invoices for outward supply (store bills)',
      from: 'MUM1C1/26/000001',
      to: 'MUM1C1/26/000002',
      total: 2,
    });

    {
      // Card and UPI payouts: the provider pays the takings less its charge.
      freshMinute();
      type Row = {
        date: string;
        mode: string;
        pos: number;
        status: string;
        difference: number;
      };
      const all = {
        action: 'settlementMatch',
        site: mum,
        from: '2026-01-01',
        to: '2027-12-31',
      };
      const before = (await ok(all)).rows as Row[];
      const due = before.filter((r) => r.pos > 0);
      expect(due.length).toBe(1);
      expect(
        due.every((r) => r.status === 'not_settled' || r.status === 'waiting'),
      ).toBe(true);
      const [a] = due as [Row];
      const fee = Math.floor((a.pos * 15) / 1000),
        feeGst = Math.round((fee * 18) / 100);
      const settledOn = a.date;
      const payout = {
        action: 'settlementSave',
        site: mum,
        provider: 'Pine Labs',
        reference: 'UTR9001',
        settledOn,
        lines: [
          { date: a.date, mode: a.mode, gross: a.pos, fee, feeGst },
          // A card payout the counter has no record of.
          { date: a.date, mode: 'card', gross: 1000, fee: 0, feeGst: 0 },
        ],
      };
      const net = a.pos + 1000 - fee - feeGst;
      expect(await ok(payout)).toMatchObject({
        gross: a.pos + 1000,
        fee,
        feeGst,
        net,
        gstLooksOff: false,
      });
      await refused(payout, 'SETTLEMENT_ALREADY_SAVED');
      await refused(
        { ...payout, reference: 'UTR9002', settledOn: '2025-01-01' },
        'SETTLED_BEFORE_SALE',
      );
      await refused(
        {
          ...payout,
          reference: 'UTR9003',
          lines: [{ ...payout.lines[0], fee: a.pos, feeGst: 1 }],
        },
        'SETTLEMENT_NOT_POSITIVE',
      );
      const after = (await ok(all)).rows as Row[];
      const row = (r: Row) =>
        after.find((x) => x.date === r.date && x.mode === r.mode);
      expect(row(a)).toMatchObject({ status: 'matched', difference: 0 });
      expect(
        after.find((x) => x.date === a.date && x.mode === 'card'),
      ).toMatchObject({ pos: 0, status: 'over', difference: 1000 });
      const books = await ok({ action: 'trial' });
      expect(books.debit).toBe(books.credit);
      const code = (c: string) => {
        const r = (
          books.accounts as { code: string; debit: string; credit: string }[]
        ).find((x) => x.code === c);
        return Number(r?.debit) - Number(r?.credit);
      };
      expect(code('5600')).toBe(fee);
      expect(code('1302')).toBe(feeGst);
      // The bank line matches the payout's journal; a matched payout stays.
      const bankId = (
        (await ok({ action: 'view' })).accounts as {
          id: string;
          systemKey: string;
        }[]
      ).find((x) => x.systemKey === 'BANK')?.id;
      await ok({
        action: 'bankImport',
        account: bankId,
        lines: [
          {
            date: settledOn,
            description: 'PINE LABS SETTLEMENT',
            reference: 'UTR9001',
            amount: net,
          },
        ],
      });
      const statement = (
        await ok({ action: 'brs', account: bankId, asOf: '2027-12-31' })
      ).notInBooks as { id: string; ref: string | null }[];
      const bankLine = statement.find((l) => l.ref === 'UTR9001')?.id;
      expect(
        await ok({ action: 'bankAutoMatch', account: bankId }),
      ).toMatchObject({ matched: 1 });
      const listed = (
        await ok({
          action: 'settlements',
          site: mum,
          from: '2026-01-01',
          to: '2027-12-31',
        })
      ).settlements;
      expect(listed).toMatchObject([
        {
          reference: 'UTR9001',
          net,
          bankMatched: true,
          cancelledAt: null,
          mdrBp: expect.any(Number),
        },
      ]);
      const cancel = {
        action: 'settlementCancel',
        settlement: listed[0].id,
        reason: 'wrong day',
      };
      await refused(cancel, 'SETTLEMENT_MATCHED_TO_BANK');
      await ok({ action: 'bankUnmatch', bankLine });
      expect(await ok(cancel)).toEqual({ ok: true });
      await refused(cancel, 'ALREADY_CANCELLED');
      const undone = (await ok(all)).rows as Row[];
      expect(
        undone.find((x) => x.date === a.date && x.mode === a.mode)?.status,
      ).toBe(
        before.find((x) => x.date === a.date && x.mode === a.mode)?.status,
      );
      const books2 = await ok({ action: 'trial' });
      expect(
        Number(
          books2.accounts.find((x: { code: string }) => x.code === '5600')
            .debit,
        ) -
          Number(
            books2.accounts.find((x: { code: string }) => x.code === '5600')
              .credit,
          ),
      ).toBe(0);
      // The same payout can be entered again once the wrong one is cancelled.
      await ok(payout);
    }

    // The printed bill: a tax invoice, or a credit note for a refund, that
    // adds up to the bill and names each item's HSN code.
    {
      freshMinute();
      const days = ['2026-12-10', '2026-12-11', '2026-12-12', offDate];
      const printed: {
        no: string;
        title: string;
        totals: { payable: number };
      }[] = [];
      for (const date of days)
        for (const bill of (await ok({ action: 'bills', site: mum, date }))
          .bills as { id: string; payable: string; no: string }[]) {
          const paper = await ok({ action: 'billPrint', bill: bill.id });
          expect(paper.no).toBe(bill.no);
          expect(paper.totals.payable).toBe(Number(bill.payable));
          expect(paper.seller).toMatchObject({
            legalName: 'Kurta Ghar LLP',
            gstin: '27AAPFU0939F1ZV',
          });
          expect(
            paper.lines.every((l: { hsn: string }) =>
              /^[0-9]{4,8}$/.test(l.hsn),
            ),
          ).toBe(true);
          printed.push(paper);
        }
      expect(printed.length).toBeGreaterThan(2);
      expect(printed.some((p) => p.title === 'tax_invoice')).toBe(true);
      for (const p of printed.filter((p) => p.title === 'credit_note'))
        expect(p.totals.payable).toBeLessThan(0);
      const first = printed[0] as { no: string };
      expect(first.no).toBeTruthy();
      const bill = (
        (await ok({ action: 'findBill', q: first.no })).bills as {
          id: string;
        }[]
      )[0]?.id;
      expect(
        (await ok({ action: 'billPrint', bill, duplicate: true })).duplicate,
      ).toBe(true);
      await refused(
        { action: 'billPrint', bill: randomUUID() },
        'BILL_NOT_FOUND',
      );
    }

    // Shopper privacy: notice, requests with their 90-day limit, a copy of
    // what is held, erasure on request and the retention rule.
    {
      freshMinute();
      expect(await ok({ action: 'privacy' })).toMatchObject({
        set: false,
        retentionMonths: null,
        open: 0,
      });
      await refused({ action: 'shopperRetention' }, 'RETENTION_OFF');
      const notice =
        'We use your mobile number for your bill and points, and for offers only if you agree.';
      await ok({
        action: 'privacySave',
        notice,
        contact: 'Asha, privacy@kurtaghar.example',
        retentionMonths: 12,
      });
      expect((await ok({ action: 'view' })).privacy).toEqual({
        notice,
        contact: 'Asha, privacy@kurtaghar.example',
      });
      const phone = (
        (await ok({ action: 'shoppers', q: '' })).shoppers as {
          phone: string;
        }[]
      )[0]?.phone as string;
      const asked = await ok({
        action: 'shopperRequest',
        phone,
        kind: 'access',
        receivedOn: '2026-12-01',
        note: 'Asked at the Andheri counter',
      });
      expect(asked).toMatchObject({ due: '2027-03-01' });
      await refused(
        {
          action: 'shopperRequest',
          phone,
          kind: 'access',
          receivedOn: '2099-01-01',
        },
        'RECEIVED_IN_FUTURE',
      );
      const copy = await ok({ action: 'shopperExport', phone });
      expect(copy).toMatchObject({
        phone,
        contact: 'Asha, privacy@kurtaghar.example',
        requests: [{ kind: 'access', status: 'open' }],
      });
      expect(copy.bills.length).toBeGreaterThan(0);
      const open = (await ok({ action: 'shopperRequests' })).requests;
      expect(open).toMatchObject([
        {
          id: asked.id,
          phone,
          kind: 'access',
          due: '2027-03-01',
          status: 'open',
        },
      ]);
      const close = {
        action: 'shopperRequestClose',
        request: asked.id,
        status: 'done',
        outcome: 'Copy of bills and points given on WhatsApp',
      };
      expect(await ok(close)).toEqual({ id: asked.id, status: 'done' });
      await refused(close, 'REQUEST_CLOSED');
      // Erasure on request closes the request it answers.
      const wipe = await ok({
        action: 'shopperRequest',
        phone,
        kind: 'erasure',
      });
      await refused(
        {
          action: 'shopperErase',
          phone: '9000000099',
          confirm: '9000000099',
          reason: 'asked',
          request: wipe.id,
        },
        'REQUEST_OTHER_SHOPPER',
      );
      expect(
        await ok({
          action: 'shopperErase',
          phone,
          confirm: phone,
          reason: 'Shopper asked',
          request: wipe.id,
        }),
      ).toMatchObject({ bills: expect.any(Number) });
      const all = (await ok({ action: 'shopperRequests', all: true })).requests;
      expect(all).toHaveLength(2);
      expect(all.every((r: { phone: string | null }) => r.phone === null)).toBe(
        true,
      );
      expect(all.map((r: { status: string }) => r.status).sort()).toEqual([
        'done',
        'done',
      ]);
      // Retention: shoppers gone over 12 months are erased; one with a
      // request still open waits.
      await ok({
        action: 'shopperConsent',
        phone: '9000000071',
        granted: true,
      });
      await ok({
        action: 'shopperConsent',
        phone: '9000000072',
        granted: true,
      });
      await ok({
        action: 'shopperRequest',
        phone: '9000000072',
        kind: 'grievance',
      });
      await postgres.ageConsent(shop, '9000000071', 400);
      await postgres.ageConsent(shop, '9000000072', 400);
      const preview = await ok({ action: 'shopperRetention' });
      expect(preview).toMatchObject({
        dryRun: true,
        months: 12,
        due: 1,
        held: 1,
      });
      expect(preview.sample).toMatchObject([{ phone: '9000000071' }]);
      expect(
        await ok({ action: 'shopperRetention', dryRun: false }),
      ).toMatchObject({ erased: 1, left: 0, held: 1 });
      expect((await ok({ action: 'shopperRetention' })).due).toBe(0);
      expect((await ok({ action: 'privacy' })).open).toBe(1);
    }

    // Data breaches: the Board and shoppers told, the full report within
    // 72 hours with its cause and fix, then closed; nothing is deleted.
    {
      freshMinute();
      const hour = 3_600_000;
      // The server reads the real clock; Date.now() is moved on above.
      const ago = (h: number) =>
        new Date(new Date().getTime() - h * hour).toISOString();
      const found = {
        action: 'breach',
        awareAt: ago(5),
        summary: 'A counter tablet with the shopper list was stolen at MUM1.',
        data: 'Mobile numbers and names',
        affected: null,
        impact: 'Shoppers may get calls from strangers.',
        mitigation: 'Tablet locked and wiped remotely.',
        shopperSteps: 'Ignore calls asking for OTPs or payments.',
      };
      await refused({ ...found, awareAt: ago(-1) }, 'AWARE_IN_FUTURE');
      const made = await ok(found);
      expect(made).toMatchObject({
        hoursLeft: 66,
        board: 'due',
        shoppers: 'due',
        report: 'due',
        state: 'open',
      });
      const list = async () =>
        (await ok({ action: 'breaches' })).breaches as {
          id: string;
          version: number;
          state: string;
        }[];
      expect(await list()).toMatchObject([{ id: made.id, version: 1 }]);
      const step = (version: number, more: Record<string, unknown>) =>
        erp({ action: 'breachUpdate', breach: made.id, version, ...more });
      await refused(
        {
          action: 'breachUpdate',
          breach: made.id,
          version: 1,
          boardToldAt: ago(6),
        },
        'STEP_BEFORE_AWARE',
      );
      expect(
        (await step(1, { boardToldAt: ago(4), affected: 140 })).body,
      ).toMatchObject({ version: 2, affected: 140, board: 'done' });
      expect((await step(2, { boardToldAt: ago(3) })).body).toMatchObject({
        code: 'BREACH_STEP_DONE',
      });
      expect((await step(1, { impact: 'Late edit' })).body).toMatchObject({
        code: 'VERSION_CONFLICT',
      });
      expect((await step(2, { shoppersToldAt: ago(3) })).body).toMatchObject({
        code: 'SHOPPERS_TOLD_NEEDS_COUNT',
      });
      expect((await step(2, { boardReportAt: ago(1) })).body).toMatchObject({
        code: 'REPORT_NEEDS_CAUSE',
      });
      await ok({
        action: 'breachUpdate',
        breach: made.id,
        version: 2,
        shoppersToldAt: ago(3),
        shoppersTold: 138,
      });
      const reported = await ok({
        action: 'breachUpdate',
        breach: made.id,
        version: 3,
        cause: 'The tablet was left unlocked at the counter.',
        remedial: 'Screen lock after one minute; shopper list off tablets.',
        boardReportAt: ago(1),
      });
      expect(reported).toMatchObject({
        shoppersTold: 138,
        report: 'done',
        state: 'reported',
      });
      expect((await step(4, { cause: 'Changed story' })).body).toMatchObject({
        code: 'BREACH_STEP_DONE',
      });
      expect(
        await ok({
          action: 'breachUpdate',
          breach: made.id,
          version: 4,
          outcome: 'Board acknowledged the report.',
        }),
      ).toMatchObject({ state: 'closed' });
      expect(await list()).toEqual([]);
      expect(
        (await ok({ action: 'breaches', all: true })).breaches,
      ).toMatchObject([{ id: made.id, state: 'closed' }]);
      expect((await step(5, { impact: 'After closing' })).body).toMatchObject({
        code: 'BREACH_CLOSED',
      });
      await refused(
        {
          action: 'breachUpdate',
          breach: randomUUID(),
          version: 1,
          impact: 'Nothing here',
        },
        'BREACH_NOT_FOUND',
      );
    }

    // Salespeople: named on bill lines, switched off but never deleted; an
    // exchange's return line comes off the salesperson who sold it.
    {
      freshMinute();
      const rk = await ok({
        action: 'salesperson',
        code: 'rk',
        name: 'Ravi Kumar',
      });
      expect(rk).toMatchObject({
        code: 'RK',
        name: 'Ravi Kumar',
        active: true,
      });
      await refused(
        { action: 'salesperson', code: 'RK', name: 'Ravi again' },
        'DUPLICATE',
      );
      const ms = await ok({
        action: 'salesperson',
        code: 'MS',
        name: 'Meena Shah',
      });
      const sold = await ok({
        action: 'bill',
        site: pun,
        date,
        lines: [{ ...lines[0], salesperson: rk.id }],
        clientRef: 'salesperson-rk-0001',
        tenders: [{ mode: 'card', amount: price.payable }],
      });
      await ok({
        action: 'salesperson',
        id: ms.id,
        code: 'MS',
        name: 'Meena Shah',
        active: false,
      });
      await refused(
        {
          action: 'bill',
          site: pun,
          date,
          lines: [{ ...lines[0], salesperson: ms.id }],
          clientRef: 'salesperson-off-0001',
          tenders: [{ mode: 'card', amount: price.payable }],
        },
        'SALESPERSON_INACTIVE',
      );
      await refused(
        {
          action: 'bill',
          site: pun,
          date,
          lines: [{ ...lines[0], salesperson: randomUUID() }],
          clientRef: 'salesperson-none-0001',
          tenders: [{ mode: 'card', amount: price.payable }],
        },
        'SALESPERSON_NOT_FOUND',
      );
      await refused(
        { action: 'salesperson', id: ms.id, code: 'MX', name: 'Meena Shah' },
        'SALESPERSON_CODE_FIXED',
      );
      expect((await ok({ action: 'salespeople' })).salespeople).toMatchObject([
        { code: 'RK' },
      ]);
      expect(
        (await ok({ action: 'salespeople', all: true })).salespeople.map(
          (p: { code: string }) => p.code,
        ),
      ).toEqual(['RK', 'MS']);
      const soldLine = (await ok({ action: 'findBill', q: sold.no })).bills[0]
        .lines[0].id;
      await ok({
        action: 'bill',
        site: pun,
        date,
        clientRef: 'salesperson-swap-0001',
        reason: 'Size exchange',
        returns: [{ line: soldLine, qty: 1000 }],
        lines: [{ item: teeL, qty: 1000, parityOf: soldLine }],
      });
      const report = await ok({
        action: 'salespersonSales',
        from: date,
        to: date,
        site: pun,
      });
      expect(report.rows[0]).toMatchObject({
        code: 'RK',
        name: 'Ravi Kumar',
        bills: 1,
        pieces: 1000,
        returned: 1000,
        taxable: 0,
        net: 0,
      });
      expect(report.rows.at(-1)).toMatchObject({ code: null });
      await refused(
        { action: 'salespersonSales', from: date, to: '2027-01-01' },
        'DATE_RANGE',
      );
    }
    // The owner's home: one day's counter sales, cash and what waits.
    expect(await ok({ action: 'today', on: '2026-12-10' })).toEqual({
      today: '2026-12-10',
      bills: 5,
      returns: 2,
      sales: 912900,
      yesterday: 0,
      cash: 263300,
      receivable: 0,
      payable: 0,
      waiting: { openDays: 0, draftOrders: 0, failedSales: 0, myTasks: 0 },
      stores: [
        { code: 'MUM1', name: 'Andheri', bills: 4, sales: 663000 },
        { code: 'PUN1', name: 'Kothrud', bills: 1, sales: 249900 },
      ],
    });
    nextMinute.mockRestore();
  }, 90000);

  it('ERP workspace: notes, tasks, mentions and who can see them', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const owner = identity,
      headers = bearer(owner.sub);
    const me = accountViewSchema.parse((await bootstrap(headers)).json());
    const shop = (
      await app.inject({
        method: 'POST',
        url: '/v1/me/shop',
        headers,
        payload: {
          name: 'Team Shop',
          kind: 'retailer',
          city: 'Pune',
          phone: '9876543210',
        },
      })
    ).json().id as string;
    const admin = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = admin;
    const staff = accountViewSchema.parse(
      (await bootstrap(bearer(admin.sub))).json(),
    );
    await postgres.provisionAdmin(platform.orgId, staff.id);
    await app.inject({
      method: 'POST',
      url: '/v1/me/console',
      headers: { ...bearer(admin.sub), 'idempotency-key': randomUUID() },
      payload: {
        action: 'grant',
        shop,
        feature: 'erp',
        end: new Date(Date.now() + 86400000).toISOString(),
        note: 'pilot',
      },
    });
    identity = owner;
    const erp = async (payload: Record<string, unknown>) => {
      const r = await app.inject({
        method: 'POST',
        url: `/v1/me/erp/${shop}`,
        headers,
        payload,
      });
      return { status: r.statusCode, body: r.json() };
    };
    const ok = async (payload: Record<string, unknown>) => {
      const r = await erp(payload);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    };
    const refused = async (payload: Record<string, unknown>, code: string) =>
      expect((await erp(payload)).body).toMatchObject({ code });
    const unit = (
      await ok({
        action: 'unit',
        code: 'MH',
        legalName: 'Team Shop LLP',
        gstin: '27AAPFU0939F1ZV',
      })
    ).id;
    const site = (code: string) =>
      ok({
        action: 'site',
        unit,
        code,
        name: code,
        kind: 'store_coco',
        stateCode: '27',
        policy: { negativeStock: true, paymentModes: ['cash'] },
      }).then((r) => r.id as string);
    const mum = await site('MUM1');
    const pun = await site('PUN1');
    await ok({
      action: 'series',
      unit,
      docType: 'pos_bill',
      fiscalYear: '2026-27',
      prefix: 'MB/',
      width: 5,
    });
    await ok({
      action: 'style',
      style: {
        code: 'TEE',
        name: 'Tee',
        hsn: '6109',
        sizes: ['M'],
        colours: ['Blue'],
        mrp: 99900,
        rsp: 99900,
        wsp: 50000,
      },
    });
    const teeM = (
      (await ok({ action: 'lookup', q: 'TEE' })).items as { id: string }[]
    )[0]?.id;
    await ok({
      action: 'dayOpen',
      site: mum,
      date: '2026-12-10',
      openingFloat: 0,
    });
    const cart = {
      site: mum,
      date: '2026-12-10',
      lines: [{ item: teeM, qty: 1000 }],
    };
    const q = await ok({ action: 'price', ...cart });
    await ok({
      action: 'bill',
      ...cart,
      clientRef: 'workspace-0001',
      tenders: [{ mode: 'cash', amount: q.payable }],
    });
    const cashier = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = cashier;
    const cashierView = accountViewSchema.parse(
      (await bootstrap(bearer(cashier.sub))).json(),
    );
    identity = owner;
    await postgres.addShopMember(shop, cashierView.id, 'member');
    await ok({ action: 'siteAccess', user: cashierView.id, sites: [pun] });

    // Shared workspace: notes and tasks, mentions in the inbox, and counter
    // staff kept out of back-office documents and other stores' bills.
    const asCashierErp = async (payload: Record<string, unknown>) => {
      identity = cashier;
      const r = await app.inject({
        method: 'POST',
        url: `/v1/me/erp/${shop}`,
        headers: bearer(cashier.sub),
        payload,
      });
      identity = owner;
      return { status: r.statusCode, body: r.json() };
    };
    const mumBill = await db.withTenant(
      { userId: me.id, orgId: shop },
      async (tx) =>
        (
          await tx.execute(
            sql`select b.doc_no no from erp_bill b join erp_site s on s.id=b.site_id where s.code='MUM1' order by b.doc_no limit 1`,
          )
        ).rows[0] as { no: string },
    );
    const space = await ok({ action: 'workspace' });
    expect(space).toMatchObject({ posts: [], unread: 0, canWrite: true });
    expect(
      (space.people as { id: string; backOffice: boolean }[]).find(
        (p) => p.id === cashierView.id,
      ),
    ).toMatchObject({ backOffice: false });
    expect(JSON.stringify(space.people)).not.toContain('@example.invalid');
    const task = await ok({
      action: 'workspacePost',
      kind: 'task',
      subject: { type: 'style', ref: 'tee' },
      body: 'Count the TEE stock in Pune before Friday.',
      assignee: cashierView.id,
      due: '2026-12-20',
    });
    await ok({
      action: 'workspacePost',
      kind: 'note',
      body: 'New price labels arrive on Monday.',
      mentions: [cashierView.id, me.id],
    });
    await refused(
      {
        action: 'workspacePost',
        kind: 'note',
        subject: { type: 'bill', ref: mumBill.no },
        body: 'Customer asked for a GST copy.',
        mentions: [cashierView.id],
      },
      'MENTION_CANNOT_SEE',
    );
    await ok({
      action: 'workspacePost',
      kind: 'note',
      subject: { type: 'bill', ref: mumBill.no },
      body: 'Customer asked for a GST copy.',
    });
    await refused(
      {
        action: 'workspacePost',
        kind: 'note',
        body: 'x',
        assignee: cashierView.id,
      },
      'TASK_FIELDS_ON_NOTE',
    );
    await refused(
      {
        action: 'workspacePost',
        kind: 'note',
        body: 'x',
        mentions: [randomUUID()],
      },
      'NOT_A_MEMBER',
    );
    await refused(
      {
        action: 'workspacePost',
        kind: 'note',
        subject: { type: 'style', ref: 'NOPE' },
        body: 'x',
      },
      'SUBJECT_NOT_FOUND',
    );
    const myPosts = await asCashierErp({ action: 'workspace', filter: 'mine' });
    expect(myPosts.status).toBe(200);
    expect(myPosts.body).toMatchObject({
      unread: 2,
      posts: [
        { kind: 'note', body: 'New price labels arrive on Monday.' },
        {
          kind: 'task',
          status: 'open',
          due: '2026-12-20',
          assignee: cashierView.id,
          subject: { type: 'style', label: 'TEE' },
          unread: true,
        },
      ],
    });
    // The Mumbai bill's note stays with those who can open Mumbai bills.
    const cashierPosts = await asCashierErp({ action: 'workspace' });
    expect((cashierPosts.body.posts as unknown[]).length).toBe(2);
    expect((await ok({ action: 'workspace' })).posts).toHaveLength(3);
    expect(
      (
        await asCashierErp({
          action: 'workspacePost',
          kind: 'note',
          subject: { type: 'invoice', ref: 'SI/00001' },
          body: 'x',
        })
      ).status,
    ).toBe(403);
    expect((await asCashierErp({ action: 'workspaceUnread' })).body).toEqual({
      unread: 2,
    });
    expect((await asCashierErp({ action: 'workspaceSeen' })).body).toEqual({
      seen: 2,
    });
    expect((await asCashierErp({ action: 'workspaceUnread' })).body).toEqual({
      unread: 0,
    });
    expect((await asCashierErp({ action: 'workspace' })).body).toMatchObject({
      unread: 0,
    });
    expect(
      (
        await asCashierErp({
          action: 'workspaceTask',
          post: task.id,
          done: true,
          version: 1,
        })
      ).body,
    ).toEqual({ id: task.id, version: 2 });
    expect(
      (
        await asCashierErp({
          action: 'workspaceTask',
          post: task.id,
          done: false,
          version: 1,
        })
      ).body,
    ).toMatchObject({ code: 'VERSION_CONFLICT' });
    const onStyle = await ok({
      action: 'workspace',
      subject: { type: 'style', ref: 'TEE' },
    });
    expect(onStyle.posts).toMatchObject([
      { id: task.id, status: 'done', doneBy: cashierView.id },
    ]);
    expect((await ok({ action: 'workspace', filter: 'open' })).posts).toEqual(
      [],
    );
  });
  it('ERP GST set-up: own rates for any goods, and bills of supply', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const owner = identity,
      headers = bearer(owner.sub);
    accountViewSchema.parse((await bootstrap(headers)).json());
    const shop = (
      await app.inject({
        method: 'POST',
        url: '/v1/me/shop',
        headers,
        payload: {
          name: 'Asha Jewels',
          kind: 'retailer',
          city: 'Pune',
          phone: '9876543210',
        },
      })
    ).json().id as string;
    const admin = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = admin;
    const staff = accountViewSchema.parse(
      (await bootstrap(bearer(admin.sub))).json(),
    );
    await postgres.provisionAdmin(platform.orgId, staff.id);
    await app.inject({
      method: 'POST',
      url: '/v1/me/console',
      headers: { ...bearer(admin.sub), 'idempotency-key': randomUUID() },
      payload: {
        action: 'grant',
        shop,
        feature: 'erp',
        end: new Date(Date.now() + 86400000).toISOString(),
        note: 'pilot',
      },
    });
    identity = owner;
    const erp = async (payload: Record<string, unknown>) => {
      const r = await app.inject({
        method: 'POST',
        url: `/v1/me/erp/${shop}`,
        headers,
        payload,
      });
      return { status: r.statusCode, body: r.json() };
    };
    const ok = async (payload: Record<string, unknown>) => {
      const r = await erp(payload);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    };
    const refused = async (payload: Record<string, unknown>, code: string) =>
      expect((await erp(payload)).body).toMatchObject({ code });

    // A regular taxpayer needs a GSTIN; a unit without one defaults to no GST.
    await refused(
      {
        action: 'unit',
        code: 'PN',
        legalName: 'Asha Jewels',
        stateCode: '27',
        gstScheme: 'regular',
      },
      'GSTIN_REQUIRED',
    );
    const reg = (
      await ok({
        action: 'unit',
        code: 'MH',
        legalName: 'Asha Jewels LLP',
        gstin: '27AAPFU0939F1ZV',
      })
    ).id as string;
    const small = (
      await ok({
        action: 'unit',
        code: 'PN',
        legalName: 'Asha Small',
        stateCode: '27',
      })
    ).id as string;
    const units = (await ok({ action: 'view' })).units as {
      id: string;
      gstScheme: string;
    }[];
    expect(units.find((u) => u.id === reg)?.gstScheme).toBe('regular');
    expect(units.find((u) => u.id === small)?.gstScheme).toBe('none');

    const store = async (unit: string, code: string) =>
      (
        await ok({
          action: 'site',
          unit,
          code,
          name: code,
          kind: 'store_coco',
          stateCode: '27',
          policy: { negativeStock: true, paymentModes: ['cash'] },
        })
      ).id as string;
    const big = await store(reg, 'PUN1');
    const tiny = await store(small, 'PUN2');
    for (const unit of [reg, small])
      await ok({
        action: 'series',
        unit,
        docType: 'pos_bill',
        fiscalYear: '2026-27',
        prefix: unit === reg ? 'AJ/' : 'AS/',
        width: 5,
      });
    await ok({
      action: 'style',
      style: {
        code: 'RING',
        name: 'Silver ring',
        hsn: '711311',
        sizes: ['7'],
        colours: ['Silver'],
        mrp: 103000,
        rsp: 103000,
        wsp: 80000,
      },
    });
    const ring = (
      (await ok({ action: 'lookup', q: 'RING' })).items as { id: string }[]
    )[0]?.id;
    const cart = (site: string) => ({
      site,
      date: '2026-12-10',
      lines: [{ item: ring, qty: 1000 }],
    });

    // Jewellery is not in the built-in rates until the shop adds its HSN.
    await refused({ action: 'price', ...cart(big) }, 'NO_GST_RATE');
    await ok({
      action: 'gstRate',
      hsn: '7113',
      from: '2026-04-01',
      rateBp: 300,
    });
    await refused(
      { action: 'gstRate', hsn: '7113', from: '2026-04-01', rateBp: 500 },
      'GST_RATE_EXISTS',
    );
    await refused(
      {
        action: 'gstRate',
        hsn: '4202',
        from: '2026-04-01',
        rateBp: 1200,
        upTo: 100000,
      },
      'GST_BAND_INCOMPLETE',
    );
    expect((await ok({ action: 'gstRates' })).rates).toEqual([
      {
        hsn: '7113',
        from: '2026-04-01',
        rate: 300,
        upTo: null,
        rateAbove: null,
      },
    ]);
    const taxed = await ok({ action: 'price', ...cart(big) });
    expect(taxed.lines[0]).toMatchObject({ rate: 300 });

    for (const site of [big, tiny])
      await ok({
        action: 'dayOpen',
        site,
        date: '2026-12-10',
        openingFloat: 0,
      });
    const sell = async (site: string, ref: string) => {
      const q = await ok({ action: 'price', ...cart(site) });
      return (await ok({
        action: 'bill',
        ...cart(site),
        clientRef: ref,
        tenders: [{ mode: 'cash', amount: q.payable }],
      })) as { id: string };
    };
    const regular = await sell(big, 'gst-setup-0001');
    const paperA = await ok({ action: 'billPrint', bill: regular.id });
    expect(paperA).toMatchObject({ title: 'tax_invoice', taxFree: false });
    expect(paperA.totals.cgst).toBe(1500);

    // The unit with no GST registration bills the full price with no tax.
    const plain = await sell(tiny, 'gst-setup-0002');
    const paperB = await ok({ action: 'billPrint', bill: plain.id });
    expect(paperB).toMatchObject({
      title: 'bill_of_supply',
      taxFree: true,
      declaration: null,
    });
    expect(paperB.totals).toMatchObject({
      taxable: 103000,
      cgst: 0,
      sgst: 0,
      igst: 0,
      payable: 103000,
    });

    // The counter's saved copy carries the rates and the unit's scheme.
    const snap = await ok({ action: 'counterSnapshot', site: tiny });
    expect(snap.store.scheme).toBe('none');
    expect(snap.gstRates).toHaveLength(1);
  });
  it('staff: invite by email, join, change role, remove', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const owner = identity,
      headers = bearer(owner.sub);
    accountViewSchema.parse((await bootstrap(headers)).json());
    const shop = (
      await app.inject({
        method: 'POST',
        url: '/v1/me/shop',
        headers,
        payload: {
          name: 'Staff Shop',
          kind: 'retailer',
          city: 'Pune',
          phone: '9876543210',
        },
      })
    ).json().id as string;
    const as = async (
      who: typeof owner,
      url: string,
      payload: Record<string, unknown>,
    ) => {
      const before = identity;
      identity = who;
      const r = await app.inject({
        method: 'POST',
        url,
        headers: bearer(who.sub),
        payload,
      });
      identity = before;
      return { status: r.statusCode, body: r.json() };
    };
    const team = (who: typeof owner, payload: Record<string, unknown>) =>
      as(who, `/v1/me/team/${shop}`, payload);
    const person = () => ({
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    });
    const cashier = person(),
      stranger = person();
    for (const p of [cashier, stranger]) {
      identity = p;
      await bootstrap(bearer(p.sub));
    }
    identity = owner;

    expect(
      (
        await team(owner, {
          action: 'invite',
          email: cashier.email.toUpperCase(),
          role: 'member',
        })
      ).status,
    ).toBe(200);
    // Only the invited email sees it; a stranger can neither see nor take it.
    expect(
      (await as(stranger, '/v1/me/invites', { action: 'list' })).body,
    ).toEqual({
      invites: [],
    });
    const mine = (await as(cashier, '/v1/me/invites', { action: 'list' })).body
      .invites as { id: string; shop: string; role: string }[];
    expect(mine).toMatchObject([{ shop: 'Staff Shop', role: 'member' }]);
    const id = mine[0]?.id as string;
    expect(
      (await as(stranger, '/v1/me/invites', { action: 'accept', id })).body,
    ).toMatchObject({ code: 'INVITE_NOT_FOUND' });
    expect(
      (await as(cashier, '/v1/me/invites', { action: 'accept', id })).body,
    ).toEqual({ org: shop });
    expect(
      (await as(cashier, '/v1/me/invites', { action: 'accept', id })).body,
    ).toMatchObject({ code: 'INVITE_NOT_FOUND' });

    const view = (await team(owner, { action: 'view' })).body as {
      members: { id: string; email: string; role: string }[];
      invites: unknown[];
    };
    expect(view.invites).toEqual([]);
    const joined = view.members.find((m) => m.email === cashier.email);
    expect(joined?.role).toBe('member');
    // Staff see the list but cannot manage it; nobody outside sees it.
    expect((await team(cashier, { action: 'view' })).status).toBe(200);
    expect(
      (
        await team(cashier, {
          action: 'invite',
          email: stranger.email,
          role: 'viewer',
        })
      ).body,
    ).toMatchObject({ code: 'FORBIDDEN' });
    expect((await team(stranger, { action: 'view' })).body).toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(
      (
        await team(owner, {
          action: 'invite',
          email: cashier.email,
          role: 'viewer',
        })
      ).body,
    ).toMatchObject({ code: 'ALREADY_A_MEMBER' });

    // An admin manages staff below admin, never other admins or the owner.
    await team(owner, { action: 'role', user: joined?.id, role: 'admin' });
    expect(
      (
        await team(cashier, {
          action: 'invite',
          email: stranger.email,
          role: 'admin',
        })
      ).body,
    ).toMatchObject({ code: 'FORBIDDEN' });
    expect(
      (
        await team(cashier, {
          action: 'invite',
          email: stranger.email,
          role: 'viewer',
        })
      ).status,
    ).toBe(200);
    const ownerId = view.members.find((m) => m.role === 'owner')?.id;
    expect(
      (await team(cashier, { action: 'remove', user: ownerId })).body,
    ).toMatchObject({ code: 'FORBIDDEN' });
    const open = (await team(owner, { action: 'view' })).body.invites as {
      id: string;
    }[];
    expect(open).toHaveLength(1);
    await team(owner, { action: 'revoke', id: open[0]?.id });
    expect(
      (await as(stranger, '/v1/me/invites', { action: 'list' })).body,
    ).toEqual({
      invites: [],
    });

    expect(
      (await team(owner, { action: 'remove', user: joined?.id })).status,
    ).toBe(200);
    expect((await team(cashier, { action: 'view' })).body).toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('every new shop gets a live website on its own address, with products listed by themselves', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const service = randomUUID(),
      cron = randomUUID();
    vi.stubEnv('STOREFRONT_SERVICE_SECRET', service);
    vi.stubEnv('STOREFRONT_BASE_DOMAIN', 'example.in');
    vi.stubEnv('STOREFRONT_VERCEL_TEAM', 'fixture-team');
    vi.stubEnv('STOREFRONT_VERCEL_PROJECT', 'fixture-project');
    vi.stubEnv('STOREFRONT_VERCEL_TOKEN', 'test-only');
    vi.stubEnv('CRON_SECRET', cron);
    vi.stubEnv(
      'WEBSITE_ENCRYPTION_KEY',
      Buffer.alloc(32, 7).toString('base64'),
    );
    const added: string[] = [],
      removed: string[] = [];
    let vercelDown = true;
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        if (url.hostname !== 'api.vercel.com')
          throw new Error('Unexpected request');
        if (vercelDown) return new Response('', { status: 500 });
        const last = url.pathname.split('/').pop() ?? '';
        if (init?.method === 'DELETE') {
          removed.push(last);
          return new Response(null, { status: 204 });
        }
        if (init?.method === 'POST') {
          const name = (JSON.parse(String(init.body)) as { name: string }).name;
          added.push(name);
          return Response.json({ name, verified: true });
        }
        return Response.json({ name: last, verified: true });
      });
    try {
      const owner = identity,
        headers = bearer(owner.sub);
      accountViewSchema.parse((await bootstrap(headers)).json());
      const start = async (h: Record<string, string>) =>
        (
          await app.inject({
            method: 'POST',
            url: '/v1/me/shop',
            headers: h,
            payload: {
              name: 'Pearl House',
              kind: 'retailer',
              city: 'Jaipur',
              phone: '9876543210',
            },
          })
        ).json().id as string;
      const shop = await start(headers);
      const manage = async (
        payload: Record<string, unknown>,
        path = 'website',
        expected = 200,
      ) => {
        const r = await app.inject({
          method: 'POST',
          url: '/v1/me/' + path + '/' + shop,
          headers: { ...headers, 'idempotency-key': randomUUID() },
          payload,
        });
        expect(
          r.statusCode,
          String(payload.action) + r.body.slice(0, 130),
        ).toBe(expected);
        return r.json();
      };
      const visit = async (domain: string, expected = 200) => {
        const r = await app.inject({
          method: 'POST',
          url: '/v1/storefront',
          headers: { 'x-site-host': domain, 'x-site-service': service },
          payload: { action: 'catalogue', channel: 'retail' },
        });
        expect(r.statusCode, domain + r.body.slice(0, 130)).toBe(expected);
        return r.json();
      };
      // The shop is live at once, on its name, in preview until a plan is bought.
      const first = await manage({ action: 'view' });
      expect(first.settings).toMatchObject({
        slug: 'pearl-house',
        name: 'Pearl House',
        retail: true,
        autoList: true,
      });
      expect(first.preview).toBe(true);
      expect(first.active).toContain('website_retail');
      expect(first.hosts).toEqual([
        expect.objectContaining({
          hostname: 'pearl-house.example.in',
          managed: true,
          state: 'live',
        }),
      ]);
      expect((await visit('pearl-house.example.in')).items).toHaveLength(0);
      // A new product shows up on the site with no publish step.
      const rack = (await manage({ action: 'rack', code: 'A' }, 'catalogue'))
        .id;
      const variant = (
        await manage(
          {
            action: 'create',
            sku: 'PH01',
            name: 'Pearl drop',
            article: '1',
            supplier: 'Studio',
            pack: 1,
            colour: 'White',
            polish: 'Gold',
            size: 'S',
            details: {
              style: 'Classic',
              category: 'Earrings',
              subcategory: 'Drop',
              tags: 'Pearl',
            },
            rate: 25000,
            aliases: [],
          },
          'catalogue',
        )
      ).id;
      await manage(
        {
          action: 'adjust',
          variant,
          rack,
          mode: 'opening',
          pieces: 2,
          version: 0,
          reason: 'Opening',
        },
        'catalogue',
      );
      const listed = (await visit('pearl-house.example.in')).items;
      expect(listed).toHaveLength(1);
      expect(listed[0].price).toBe(25000);
      // The trader can still hide one product.
      const product = (await manage({ action: 'view' }, 'catalogue')).items[0]
        .product;
      // A first trade listing on an auto-listed shop must not hide retail.
      const tradeOnly = {
        action: 'publish',
        products: [product],
        retail: false,
        trade: true,
        keep: true,
      };
      await manage(tradeOnly, 'website', 402);
      const merchant = accountViewSchema.parse(
        (await bootstrap(headers)).json(),
      );
      await db.withTenant({ orgId: shop, userId: merchant.id }, (tx) =>
        tx.execute(
          sql`insert into shop_entitlement(org_id,id,feature,source,ends_at,note) values(${shop},${randomUUID()},'website_trade','grant',now()+interval '1 day','Preview trial')`,
        ),
      );
      await manage(tradeOnly, 'website', 409);
      await manage({
        action: 'settings',
        version: first.settings.version,
        settings: {
          ...first.settings,
          version: undefined,
          revision: undefined,
          trade: true,
        },
      });
      const tradeStatus = await manage(tradeOnly);
      expect(tradeStatus.listing.trade).toMatchObject({
        ready: 0,
        missingPrice: 1,
        hiddenOrEmpty: 0,
      });
      expect((await visit('pearl-house.example.in')).items).toHaveLength(1);
      await manage({
        action: 'publish',
        products: [product],
        retail: false,
        trade: false,
      });
      expect((await visit('pearl-house.example.in')).items).toHaveLength(0);
      await manage(tradeOnly);
      expect((await visit('pearl-house.example.in')).items).toHaveLength(0);
      const status = await manage({ ...tradeOnly, retail: true, trade: false });
      expect(status.listing).toMatchObject({
        preview: true,
        retail: { ready: 1, missingPrice: 0, hiddenOrEmpty: 0 },
      });
      expect((await manage({ action: 'view' })).designs).toContainEqual(
        expect.objectContaining({ id: product, retail: true, trade: true }),
      );
      expect((await visit('pearl-house.example.in')).items).toHaveLength(1);
      // Vercel was down at sign-up, so the daily job adds the address later.
      expect(added).toEqual([]);
      await db.withTenant(
        { orgId: platform.orgId, userId: platform.orgId },
        (tx) =>
          tx.execute(
            sql`update website_host set check_at=now() where hostname='pearl-house.example.in'`,
          ),
      );
      vercelDown = false;
      const job = (auth?: string) =>
        app.inject({
          method: 'GET',
          url: '/v1/jobs/website-domains',
          headers: auth ? { authorization: auth } : {},
        });
      expect((await job()).statusCode).toBe(403);
      expect((await job('Bearer ' + randomUUID())).statusCode).toBe(403);
      const ran = await job('Bearer ' + cron);
      expect(ran.statusCode).toBe(200);
      expect(ran.json().processed).toBeGreaterThanOrEqual(1);
      expect(added).toContain('pearl-house.example.in');
      expect((await job('Bearer ' + cron)).json().processed).toBe(0);
      // A new free address replaces the old one straight away.
      const before = await manage({ action: 'view' });
      await manage({
        action: 'settings',
        version: before.settings.version,
        settings: {
          ...before.settings,
          slug: 'pearl-jewels',
          version: undefined,
          revision: undefined,
        },
      });
      expect(added).toContain('pearl-jewels.example.in');
      expect(removed).toContain('pearl-house.example.in');
      await visit('pearl-house.example.in', 404);
      expect((await visit('pearl-jewels.example.in')).items).toHaveLength(1);
      // A second shop with the same name gets its own address.
      const other = {
        sub: randomUUID(),
        email: randomUUID() + '@example.invalid',
        verified: true,
      };
      identity = other;
      accountViewSchema.parse((await bootstrap(bearer(other.sub))).json());
      const second = await start(bearer(other.sub));
      identity = owner;
      const rows = await db.withTenant(
        { orgId: platform.orgId, userId: platform.orgId },
        (tx) =>
          tx.execute<{ hostname: string }>(
            sql`select hostname from website_host where shop_id=${second}`,
          ),
      );
      expect(rows.rows.map((r) => r.hostname)).toEqual([
        expect.stringMatching(/^pearl-house-[0-9a-f]{4}\.example\.in$/),
      ]);
    } finally {
      fetchMock.mockRestore();
      vi.unstubAllEnvs();
    }
  }, 60000);
  it('creates one shop per sign-up, lists every account and suspends a shop', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const owner = identity,
      ownerHeaders = bearer(owner.sub);
    const ownerAccount = accountViewSchema.parse(
      (await bootstrap(ownerHeaders)).json(),
    );
    const as = (who: Identity) => (identity = who);
    const mine = () =>
      app.inject({ method: 'GET', url: '/v1/me/shop', headers: ownerHeaders });
    const start = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/shop',
        headers: ownerHeaders,
        payload,
      });
    expect((await mine()).json()).toEqual({ id: null });
    const answers = {
      name: 'Sharma Jewellers',
      kind: 'wholesaler',
      city: 'New Delhi',
      phone: '+91 98765 43210',
    };
    expect((await start({ ...answers, phone: '12345' })).statusCode).toBe(400);
    // Double-click or two tabs: exactly one shop is created.
    const both = await Promise.all([start(answers), start(answers)]);
    expect(both.map((r) => r.statusCode)).toEqual([200, 200]);
    const ids = both.map((r) => (r.json() as { id: string }).id);
    expect(ids[0]).toBe(ids[1]);
    expect(both.map((r) => r.json().created).sort()).toEqual([false, true]);
    const shop = ids[0] as string;
    expect((await mine()).json()).toEqual({ id: shop });
    const access = membership.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/v1/me/access',
          headers: ownerHeaders,
        })
      ).json(),
    );
    expect(access.shops).toHaveLength(1);
    expect(access.shops[0]).toMatchObject({
      id: shop,
      name: 'Sharma Jewellers',
      status: 'trial',
      owner: true,
      suspended: false,
      days: 14,
    });
    expect(access.shops[0]?.features.sort()).toEqual([
      'ai_labels',
      'billing',
      'catalogue_stock',
      'erp',
      'website_retail',
    ]);
    const gate = () =>
      app.inject({
        method: 'GET',
        url: `/v1/me/access/${shop}/billing`,
        headers: ownerHeaders,
      });
    expect((await gate()).statusCode).toBe(200);
    // A shop owner is not platform staff.
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/v1/me/console',
          headers: ownerHeaders,
        })
      ).statusCode,
    ).toBe(403);

    const admin = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    as(admin);
    const adminHeaders = bearer(admin.sub);
    const staff = accountViewSchema.parse(
      (await bootstrap(adminHeaders)).json(),
    );
    await postgres.provisionAdmin(platform.orgId, staff.id);
    const list = async () =>
      dashboard.parse(
        (
          await app.inject({
            method: 'GET',
            url: '/v1/me/console',
            headers: adminHeaders,
          })
        ).json(),
      );
    const submit = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/console',
        headers: { ...adminHeaders, 'idempotency-key': randomUUID() },
        payload,
      });
    let state = await list();
    expect(state.accounts.find((a) => a.id === ownerAccount.id)).toMatchObject({
      email: owner.email,
      shop,
      signIns: 1,
    });
    expect(state.accounts.find((a) => a.id === staff.id)?.shop).toBeNull();
    expect(state.shops.find((s) => s.id === shop)).toMatchObject({
      kind: 'wholesaler',
      city: 'New Delhi',
      phone: '9876543210',
      suspended: false,
    });
    expect(
      (await submit({ action: 'suspend', shop, note: '' })).statusCode,
    ).toBe(400);
    expect(
      (await submit({ action: 'suspend', shop, note: 'unpaid' })).statusCode,
    ).toBe(200);
    expect(
      (await submit({ action: 'suspend', shop, note: 'again' })).statusCode,
    ).toBe(409);
    state = await list();
    expect(state.shops.find((s) => s.id === shop)?.suspended).toBe(true);
    as(owner);
    const blocked = await gate();
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ code: 'SHOP_SUSPENDED' });
    as(admin);
    expect((await submit({ action: 'resume', shop })).statusCode).toBe(200);
    as(owner);
    expect((await gate()).statusCode).toBe(200);
    vi.unstubAllEnvs();
  }, 60000);
  it('versions untouched launch defaults once, preserving deliberate price changes', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    try {
      const headers = bearer(identity.sub);
      const actor = accountViewSchema.parse((await bootstrap(headers)).json());
      await postgres.provisionAdmin(platform.orgId, actor.id);
      await db.withTenant(
        { userId: actor.id, orgId: platform.orgId },
        async (tx) => {
          for (const [code, version, net] of [
            ['labels', 1, 200000],
            ['website', 1, 200000],
            ['website', 2, 350000],
          ] as const) {
            await tx.execute(
              sql`insert into plan(id,org_id,created_by,code,version,net_paise) values(${randomUUID()},${platform.orgId},${actor.id},${code},${version},${net})`,
            );
          }
        },
      );
      for (let i = 0; i < 2; i++) {
        const result = dashboard.parse(
          (
            await app.inject({ method: 'GET', url: '/v1/me/console', headers })
          ).json(),
        );
        expect(result.prices.find((p) => p.code === 'labels')).toMatchObject({
          version: 2,
          net: 300000,
        });
        expect(result.prices.find((p) => p.code === 'website')).toMatchObject({
          version: 2,
          net: 350000,
        });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  }, 30000);
  it('shows each shop its own plan, payments, usage and agreed terms', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId)
      .stubEnv('RAZORPAY_WEBHOOK_SECRET', randomUUID())
      .stubEnv('RAZORPAY_KEY_ID', 'rzp_test_' + randomUUID())
      .stubEnv('RAZORPAY_KEY_SECRET', randomUUID())
      .stubEnv('RAZORPAY_TOTAL_COUNT', '12');
    const owner = identity,
      headers = bearer(owner.sub);
    await bootstrap(headers);
    const shop = (
      await app.inject({
        method: 'POST',
        url: '/v1/me/shop',
        headers,
        payload: {
          name: 'Plan Test Jewels',
          kind: 'retailer',
          city: 'Delhi',
          phone: '9876543210',
        },
      })
    ).json().id as string;
    const page = (who = headers) =>
      app.inject({ method: 'GET', url: '/v1/me/plan/' + shop, headers: who });
    const first = billingView.parse((await page()).json());
    expect(first.shop.name).toBe('Plan Test Jewels');
    expect(first.shop.status).toBe('trial');
    expect(first.shop.features).toContain('erp');
    expect(first.subscriptions).toEqual([]);
    expect(first.terms).toEqual({
      current: TERMS_VERSION,
      accepted: null,
      at: null,
    });
    // Every plan has a price, including the ERP plans added after the first five.
    expect(first.prices.map((p) => p.code).sort()).toEqual([
      'build',
      'combo',
      'erp',
      'erp_suite',
      'labels',
      'labels_billing',
      'website',
    ]);
    const mock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ id: 'plan_mock' }))
      .mockResolvedValueOnce(
        Response.json({ id: 'sub_mock', short_url: 'https://rzp.io/mock' }),
      );
    vi.stubGlobal('fetch', mock);
    try {
      const buy = (payload: Record<string, unknown>) =>
        app.inject({
          method: 'POST',
          url: '/v1/me/checkout',
          headers: { ...headers, 'idempotency-key': randomUUID() },
          payload,
        });
      expect(
        (await buy({ shop, code: 'erp_suite', version: 1 })).statusCode,
      ).toBe(400);
      expect(
        (
          await buy({
            shop,
            code: 'erp_suite',
            version: 1,
            terms: TERMS_VERSION,
          })
        ).statusCode,
      ).toBe(200);
    } finally {
      vi.unstubAllGlobals();
    }
    const after = billingView.parse((await page()).json());
    expect(after.terms.accepted).toBe(TERMS_VERSION);
    expect(after.subscriptions).toHaveLength(1);
    expect(after.subscriptions[0]).toMatchObject({
      code: 'erp_suite',
      method: 'razorpay',
    });
    const stranger = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = stranger;
    await bootstrap(bearer(stranger.sub));
    expect((await page(bearer(stranger.sub))).statusCode).toBe(403);
    identity = owner;
    // When the trial ends without a paid ERP plan, ERP locks with a plan hint.
    await postgres.ageShop(shop, 15);
    const ended = await app.inject({
      method: 'GET',
      url: '/v1/me/access/' + shop + '/erp',
      headers,
    });
    expect(ended.statusCode).toBe(402);
    expect(ended.json()).toMatchObject({ code: 'feature_locked', plan: 'erp' });
    vi.unstubAllEnvs();
  }, 30000);
  it('owner pays the one-time setup fee Newvora priced, once, for the full amount', async () => {
    const platform = await postgres.seedOrganization();
    const secret = randomUUID();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId)
      .stubEnv('RAZORPAY_WEBHOOK_SECRET', secret)
      .stubEnv('RAZORPAY_KEY_ID', 'rzp_test_' + randomUUID())
      .stubEnv('RAZORPAY_KEY_SECRET', randomUUID())
      .stubEnv('RAZORPAY_TOTAL_COUNT', '12')
      .stubEnv('NEWVORA_GSTIN', '')
      .stubEnv('NEWVORA_PAN', 'abcde1234f');
    const owner = identity,
      headers = bearer(owner.sub);
    await bootstrap(headers);
    const shop = (
      await app.inject({
        method: 'POST',
        url: '/v1/me/shop',
        headers,
        payload: {
          name: 'Setup Test Jewels',
          kind: 'wholesaler',
          city: 'Delhi',
          phone: '9876543210',
        },
      })
    ).json().id as string;
    const pay = (payload: Record<string, unknown>, who = headers) =>
      app.inject({
        method: 'POST',
        url: '/v1/me/setup-checkout',
        headers: { ...who, 'idempotency-key': randomUUID() },
        payload: { shop, terms: TERMS_VERSION, ...payload },
      });
    const picked = { stock_small: 1, sticker_format: 2, whatsapp: 1 };
    const sent: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        sent.push(JSON.parse(String(init.body)));
        return Response.json({
          id: 'plink_setup' + sent.length,
          short_url: 'https://rzp.io/setup',
        });
      }),
    );
    try {
      // A page showing a different total is refused; Newvora's own price wins.
      expect((await pay({ picked, total: 16_500 })).statusCode).toBe(409);
      // Work over ₹40,000 is priced by an expert, not paid here.
      expect(
        (
          await pay({
            picked: { website: 1, marketplace: 3, ad_tracking: 1 },
            total: 40_000,
          })
        ).statusCode,
      ).toBe(409);
      const ok = await pay({ picked, total: 17_500 });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toEqual({ ok: true, url: 'https://rzp.io/setup' });
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        amount: 1_750_000,
        currency: 'INR',
        accept_partial: false,
      });
      // A second quote replaces the unpaid one.
      expect((await pay({ picked, total: 17_500 })).statusCode).toBe(200);
    } finally {
      vi.unstubAllGlobals();
    }
    const view = () =>
      app
        .inject({ method: 'GET', url: '/v1/me/plan/' + shop, headers })
        .then((r) => billingView.parse(r.json()));
    let page = await view();
    expect(page.seller?.pan).toBe('ABCDE1234F');
    expect(page.setupOrders.map((o) => o.status)).toEqual([
      'created',
      'cancelled',
    ]);
    expect(page.setupOrders[0]?.lines.map((l) => l.id)).toEqual([
      'base',
      'stock_small',
      'sticker_format',
      'whatsapp',
    ]);
    const hook = (
      id: string,
      eventId: string,
      paid: number,
      amount = 1_750_000,
    ) => {
      const payload = JSON.stringify({
        event: 'payment_link.paid',
        created_at: now() - 5,
        payload: {
          payment_link: {
            entity: {
              id,
              amount,
              amount_paid: paid,
              currency: 'INR',
              status: 'paid',
            },
          },
        },
      });
      return app.inject({
        method: 'POST',
        url: '/v1/webhooks/razorpay',
        payload,
        headers: {
          'content-type': 'application/json',
          'x-razorpay-event-id': eventId,
          'x-razorpay-signature': createHmac('sha256', secret)
            .update(payload)
            .digest('hex'),
        },
      });
    };
    expect((await hook('plink_setup2', 'setup_short', 100)).statusCode).toBe(
      409,
    );
    expect(
      (await hook('plink_setup2', 'setup_full', 1_750_000)).statusCode,
    ).toBe(200);
    expect(
      (await hook('plink_setup2', 'setup_full', 1_750_000)).statusCode,
    ).toBe(200);
    expect((await hook('plink_unknown', 'setup_x', 1_750_000)).statusCode).toBe(
      409,
    );
    page = await view();
    expect(page.setupOrders[0]).toMatchObject({
      status: 'paid',
      amount: 1_750_000,
    });
    // The website setup is the same service through either checkout.
    const access = async () =>
      membership
        .parse(
          (
            await app.inject({ method: 'GET', url: '/v1/me/access', headers })
          ).json(),
        )
        .shops.find((s) => s.id === shop);
    const buy = (code: 'website' | 'build') =>
      app.inject({
        method: 'POST',
        url: '/v1/me/checkout',
        headers: { ...headers, 'idempotency-key': randomUUID() },
        payload: { shop, code, version: 1, terms: TERMS_VERSION },
      });
    const bundled = { picked: { website: 1 }, total: 25_000 };
    const links = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          id: 'plink_bundle',
          short_url: 'https://rzp.io/setup',
        }),
      )
      .mockResolvedValueOnce(Response.json({ id: 'plan_website' }))
      .mockResolvedValueOnce(
        Response.json({
          id: 'sub_website',
          short_url: 'https://rzp.io/website',
        }),
      );
    vi.stubGlobal('fetch', links);
    try {
      expect((await pay(bundled)).statusCode).toBe(200);
      expect(await access()).toMatchObject({ built: false, orders: ['build'] });
      expect((await buy('build')).statusCode).toBe(409);
      expect((await buy('website')).statusCode).toBe(409);
      expect((await pay(bundled)).statusCode).toBe(409);
      expect(links).toHaveBeenCalledTimes(1);
      expect(
        (await hook('plink_bundle', 'setup_site', 2_500_000, 2_500_000))
          .statusCode,
      ).toBe(200);
      expect(await access()).toMatchObject({ built: true, orders: ['build'] });
      expect((await buy('build')).statusCode).toBe(409);
      expect((await pay(bundled)).statusCode).toBe(409);
      expect((await buy('website')).statusCode).toBe(200);
      expect(links).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
    }
    // Another person, even a member, never sees the shop's setup orders.
    const other = {
      sub: randomUUID(),
      email: randomUUID() + '@example.invalid',
      verified: true,
    };
    identity = other;
    await bootstrap(bearer(other.sub));
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/v1/me/plan/' + shop,
          headers: bearer(other.sub),
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await pay({ picked, total: 17_500 }, bearer(other.sub))).statusCode,
    ).toBe(403);
    identity = owner;
    vi.unstubAllEnvs();
  }, 30000);
  it('binds signed test payments, rejects mismatch, deduplicates replay and applies grace', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    const secret = randomUUID();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId)
      .stubEnv('RAZORPAY_WEBHOOK_SECRET', secret)
      .stubEnv('RAZORPAY_KEY_ID', 'rzp_test_' + randomUUID())
      .stubEnv('RAZORPAY_KEY_SECRET', randomUUID())
      .stubEnv('RAZORPAY_TOTAL_COUNT', '12');
    const headers = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    await postgres.provisionAdmin(platform.orgId, actor.id);
    await postgres.addShopMember(shop, actor.id, 'viewer');
    await postgres.ageShop(shop, 30);
    const gate = (f: string) =>
      app.inject({
        method: 'GET',
        url: '/v1/me/access/' + shop + '/' + f,
        headers,
      });
    const mock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ id: 'plan_mock' }))
      .mockResolvedValueOnce(
        Response.json({ id: 'sub_mock', short_url: 'https://rzp.io/mock' }),
      );
    vi.stubGlobal('fetch', mock);
    try {
      const buy = (code: string, key = randomUUID()) =>
        app.inject({
          method: 'POST',
          url: '/v1/me/checkout',
          headers: { ...headers, 'idempotency-key': key },
          payload: { shop, code, version: 1, terms: TERMS_VERSION },
        });
      const key = randomUUID();
      expect((await buy('labels', key)).statusCode).toBe(200);
      expect((await buy('labels', key)).statusCode).toBe(200);
      expect(mock).toHaveBeenCalledTimes(2);
      const hook = (
        event: string,
        eventId: string,
        created_at: number,
        amount = 354000,
      ) => {
        const payload = JSON.stringify({
          event,
          created_at,
          payload: {
            subscription: {
              entity: {
                id: 'sub_mock',
                plan_id: ['renew', 'pending', 'c', 'final'].includes(eventId)
                  ? 'plan_next'
                  : 'plan_mock',
                current_end: now() + 86400,
              },
            },
            payment: {
              entity: { amount, currency: 'INR', invoice_id: 'inv_mock' },
            },
            payment_link: {
              entity: {
                id: 'plink_mock',
                amount: 1770000,
                amount_paid: 1770000,
                currency: 'INR',
                status: 'paid',
              },
            },
          },
        });
        return app.inject({
          method: 'POST',
          url: '/v1/webhooks/razorpay',
          payload,
          headers: {
            'content-type': 'application/json',
            'x-razorpay-event-id': eventId,
            'x-razorpay-signature': createHmac('sha256', secret)
              .update(payload)
              .digest('hex'),
          },
        });
      };
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/webhooks/razorpay',
            payload: { event: 'subscription.activated' },
            headers: { 'x-razorpay-signature': 'bad' },
          })
        ).statusCode,
      ).toBe(401);
      expect((await gate('ai_labels')).statusCode).toBe(402);
      const t = now() - 10;
      expect((await hook('subscription.activated', 'a', t)).statusCode).toBe(
        200,
      );
      expect((await hook('subscription.activated', 'a', t)).statusCode).toBe(
        200,
      );
      expect(
        (await hook('subscription.charged', 'b', t + 1, 2)).statusCode,
      ).toBe(409);
      expect((await hook('subscription.charged', 'b', t + 1)).statusCode).toBe(
        200,
      );
      expect((await gate('ai_labels')).statusCode).toBe(200);
      expect((await gate('billing')).statusCode).toBe(402);
      const snapshot = async () =>
        dashboard.parse(
          (
            await app.inject({ method: 'GET', url: '/v1/me/console', headers })
          ).json(),
        );
      const change = async (code: string, plan: string, schedule: string) => {
        const current = (await snapshot()).payments.find(
          (p) => p.shop === shop && p.code !== 'build',
        );
        if (!current) throw new Error('Subscription missing');
        mock
          .mockResolvedValueOnce(Response.json({ id: plan }))
          .mockResolvedValueOnce(
            Response.json({
              id: 'sub_mock',
              status: 'active',
              plan_id: schedule === 'now' ? plan : 'plan_combo',
            }),
          );
        const r = await app.inject({
          method: 'POST',
          url: '/v1/me/console',
          headers: { ...headers, 'idempotency-key': randomUUID() },
          payload: {
            action: 'change',
            id: current.id,
            shop,
            code,
            version: current.version,
            priceVersion: 1,
          },
        });
        expect(r.statusCode).toBe(200);
        expect(mock).toHaveBeenLastCalledWith(
          'https://api.razorpay.com/v1/subscriptions/sub_mock',
          expect.objectContaining({
            method: 'PATCH',
            body: JSON.stringify({
              plan_id: plan,
              schedule_change_at: schedule,
            }),
          }),
        );
      };
      await change('combo', 'plan_combo', 'now');
      expect((await gate('billing')).statusCode).toBe(200);
      await change('labels', 'plan_next', 'cycle_end');
      expect((await gate('billing')).statusCode).toBe(200);
      expect(
        (await hook('subscription.charged', 'renew', t + 1)).statusCode,
      ).toBe(200);
      expect((await gate('billing')).statusCode).toBe(402);

      expect(
        (await hook('subscription.pending', 'pending', t + 2)).statusCode,
      ).toBe(200);
      expect((await hook('subscription.halted', 'c', t + 3)).statusCode).toBe(
        200,
      );
      expect((await gate('ai_labels')).statusCode).toBe(200);
      expect((await buy('website')).statusCode).toBe(409);
      mock.mockResolvedValueOnce(
        Response.json({ id: 'plink_mock', short_url: 'https://rzp.io/build' }),
      );
      expect((await buy('build')).statusCode).toBe(200);
      expect((await hook('payment_link.paid', 'd', t + 3)).statusCode).toBe(
        200,
      );
      const res = await app.inject({
        method: 'GET',
        url: '/v1/me/console',
        headers,
      });
      expect(res.json()).toMatchObject({
        payments: [
          { status: 'paid' },
          {
            status: 'halted',
            events: [
              'subscription.halted',
              'subscription.pending',
              'subscription.charged',
              'subscription.charged',
              'subscription.activated',
            ],
          },
        ],
      });
      expect((await hook('subscription.charged', 'late', t)).statusCode).toBe(
        200,
      );
      const after = await app.inject({
        method: 'GET',
        url: '/v1/me/console',
        headers,
      });
      expect(dashboard.parse(after.json()).payments[1]?.status).toBe('halted');
      await postgres.ageShop(shop, 8);
      expect((await gate('ai_labels')).statusCode).toBe(402);
      expect(
        (await hook('subscription.cancelled', 'final', t + 4)).statusCode,
      ).toBe(200);
      expect((await buy('labels')).statusCode).toBe(409);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  }, 30000);
  it('lets the owner pause autopay within the yearly allowance and resume it', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    const secret = randomUUID();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId)
      .stubEnv('RAZORPAY_WEBHOOK_SECRET', secret)
      .stubEnv('RAZORPAY_KEY_ID', 'rzp_test_' + randomUUID())
      .stubEnv('RAZORPAY_KEY_SECRET', randomUUID())
      .stubEnv('RAZORPAY_TOTAL_COUNT', '12');
    const headers = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    await postgres.addShopMember(shop, actor.id, 'owner');
    await postgres.ageShop(shop, 30);
    const gate = (f: string) =>
      app.inject({
        method: 'GET',
        url: '/v1/me/access/' + shop + '/' + f,
        headers,
      });
    const mock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ id: 'plan_own' }))
      .mockResolvedValueOnce(
        Response.json({ id: 'sub_own', short_url: 'https://rzp.io/own' }),
      );
    vi.stubGlobal('fetch', mock);
    try {
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/me/checkout',
            headers: { ...headers, 'idempotency-key': randomUUID() },
            payload: { shop, code: 'labels', version: 1, terms: TERMS_VERSION },
          })
        ).statusCode,
      ).toBe(200);
      const payload = JSON.stringify({
        event: 'subscription.charged',
        created_at: now() - 5,
        payload: {
          subscription: {
            entity: {
              id: 'sub_own',
              plan_id: 'plan_own',
              current_end: now() + 20 * 86400,
            },
          },
          payment: {
            entity: { amount: 354000, currency: 'INR', invoice_id: 'inv_own' },
          },
        },
      });
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/webhooks/razorpay',
            payload,
            headers: {
              'content-type': 'application/json',
              'x-razorpay-event-id': 'own1',
              'x-razorpay-signature': createHmac('sha256', secret)
                .update(payload)
                .digest('hex'),
            },
          })
        ).statusCode,
      ).toBe(200);
      expect((await gate('ai_labels')).statusCode).toBe(200);
      // The owner pauses for 30 days, sees when it resumes, then resumes early.
      const own = async (payload: Record<string, unknown>) =>
        app.inject({
          method: 'POST',
          url: '/v1/me/plan-action',
          headers: { ...headers, 'idempotency-key': randomUUID() },
          payload: { shop, ...payload },
        });
      const page = async () =>
        (
          await app.inject({
            method: 'GET',
            url: '/v1/me/plan/' + shop,
            headers,
          })
        ).json() as {
          pause: { used: number; left: number; resumeAt: string | null };
          subscriptions: { id: string; status: string; version: number }[];
        };
      const live = (await page()).subscriptions.find((x) =>
        ['active', 'charged'].includes(x.status),
      );
      if (!live) throw new Error('No live plan ');
      expect(
        (
          await own({
            action: 'pause',
            id: live.id,
            version: live.version,
            days: 91,
          })
        ).statusCode,
      ).toBe(400);
      mock.mockResolvedValueOnce(
        Response.json({ id: 'sub_own', status: 'paused' }),
      );
      expect(
        (
          await own({
            action: 'pause',
            id: live.id,
            version: live.version,
            days: 30,
          })
        ).statusCode,
      ).toBe(200);
      expect(mock).toHaveBeenLastCalledWith(
        'https://api.razorpay.com/v1/subscriptions/sub_own/pause',
        expect.objectContaining({ method: 'POST' }),
      );
      const paused = await page();
      // A day of pause counts as soon as it starts.
      expect(paused.pause.left).toBe(89);
      expect(
        Date.parse(paused.pause.resumeAt ?? '') - Date.now(),
      ).toBeGreaterThan(29 * 86_400_000);
      const held = paused.subscriptions.find((x) => x.id === live.id);
      expect(held?.status).toBe('paused');
      mock.mockResolvedValueOnce(
        Response.json({ id: 'sub_own', status: 'active' }),
      );
      expect(
        (await own({ action: 'resume', id: live.id, version: held?.version }))
          .statusCode,
      ).toBe(200);
      expect(mock).toHaveBeenLastCalledWith(
        'https://api.razorpay.com/v1/subscriptions/sub_own/resume',
        expect.objectContaining({ method: 'POST' }),
      );
      const back = await page();
      expect(back.pause.resumeAt).toBeNull();
      expect(back.subscriptions.find((x) => x.id === live.id)?.status).toBe(
        'active',
      );
      expect((await gate('ai_labels')).statusCode).toBe(200);
      // The daily job refuses callers without the cron secret.
      expect(
        (await app.inject({ method: 'GET', url: '/v1/jobs/plan-resume' }))
          .statusCode,
      ).toBe(403);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  }, 30000);
  it('checks the first two AI readers once a day and records why one failed', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    vi.stubEnv('CRON_SECRET', 'synthetic-cron-secret-0123456789');
    for (const k of [
      'AI_ALLOW_CROSS_REGION',
      'LABEL_EXTERNAL_AI',
      'LABEL_PROCESSING_APPROVED',
    ])
      vi.stubEnv(k, 'true');
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    vi.stubEnv('DEEPSEEK_API_KEY', 'synthetic-reader-key-1');
    vi.stubEnv('GEMINI_API_KEY', 'synthetic-reader-key-2');
    const outbound = vi.fn(async (url: string | URL | Request) =>
      String(url) === 'https://api.deepseek.com/models'
        ? Response.json({
            data: [
              { id: 'deepseek-flash', input_modalities: ['text', 'image'] },
            ],
          })
        : String(url).includes('deepseek')
          ? Response.json({
              choices: [{ message: { content: '{"ok":true}' } }],
              usage: { total_tokens: 12 },
            })
          : new Response(null, { status: 404 }),
    );
    vi.stubGlobal('fetch', outbound);
    try {
      expect(
        (await app.inject({ method: 'GET', url: '/v1/jobs/ai-health' }))
          .statusCode,
      ).toBe(403);
      const res = await app.inject({
        method: 'GET',
        url: '/v1/jobs/ai-health',
        headers: { authorization: 'Bearer synthetic-cron-secret-0123456789' },
      });
      expect(res.statusCode).toBe(200);
      // An earlier test may have left Gemini resting; then only DeepSeek is asked.
      const checked = res.json().checked as {
        provider: string;
        status: string;
      }[];
      expect(checked[0]).toMatchObject({ provider: 'deepseek', status: 'ok' });
      for (const c of checked.slice(1))
        expect(c).toMatchObject({
          provider: 'gemini',
          status: 'failed:model_not_found',
        });
      const rows = await db.withTenant(
        { orgId: platform.orgId, userId: platform.orgId },
        async (tx) =>
          (
            await tx.execute(
              sql`select provider,status,tokens from ai_call order by created_at`,
            )
          ).rows,
      );
      expect(rows).toMatchObject(
        checked.map((c) => ({
          provider: c.provider,
          status: 'health:' + c.status,
        })),
      );
      expect(rows[0]).toMatchObject({ tokens: '12' });
      const again = await app.inject({
        method: 'GET',
        url: '/v1/jobs/ai-health',
        headers: { authorization: 'Bearer synthetic-cron-secret-0123456789' },
      });
      expect(again.json()).toEqual({ checked: [] });
      expect(outbound).toHaveBeenCalledTimes(checked.length + 1);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it('enforces roles and returns a plan hint on locked feature requests', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const headers = bearer(identity.sub);
    const actor = accountViewSchema.parse((await bootstrap(headers)).json());
    const ids = [];
    for (const role of [
      'viewer',
      'owner',
      'admin',
      'member',
      'accountant',
      'manager',
    ]) {
      const { orgId } = await postgres.seedOrganization();
      ids.push(orgId);
      await postgres.addShopMember(orgId, actor.id, role);
      const view = await app.inject({
        method: 'POST',
        url: '/v1/me/labels/' + orgId,
        headers: { ...headers, 'idempotency-key': randomUUID() },
        payload: { action: 'view', counter: 'Main' },
      });
      expect(view.statusCode).toBe(role === 'owner' ? 200 : 403);
      if (role === 'owner') {
        const expired = (await postgres.seedOrganization()).orgId;
        await postgres.ageShop(expired, 30);
        await postgres.addShopMember(expired, actor.id, 'owner');
        const denied = await app.inject({
          method: 'POST',
          url: '/v1/me/labels/' + expired,
          headers: { ...headers, 'idempotency-key': randomUUID() },
          payload: { action: 'rack', code: 'A1' },
        });
        expect(denied.statusCode).toBe(402);
        expect(denied.json().code).toBe('feature_locked');
      }

      expect(
        (await app.inject({ method: 'GET', url: '/v1/me/console', headers }))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/me/checkout',
            headers: { ...headers, 'idempotency-key': randomUUID() },
            payload: {
              shop: orgId,
              code: 'labels',
              version: 1,
              terms: TERMS_VERSION,
            },
          })
        ).statusCode,
      ).toBe(role === 'owner' ? 503 : 403);
    }
    const read = await app.inject({
      method: 'GET',
      url: '/v1/me/access',
      headers,
    });
    expect(read.statusCode).toBe(200);
    expect(read.json<{ shops: unknown[] }>().shops).toHaveLength(7);
    const check = (shop: string, feature: string) =>
      app.inject({
        method: 'GET',
        url: '/v1/me/access/' + shop + '/' + feature,
        headers,
      });
    const shop = ids[0];
    if (!shop) throw new Error('Missing shop fixture');
    expect((await check(shop, 'ai_labels')).statusCode).toBe(200);
    const locked = await check(shop, 'website_trade');
    expect(locked.statusCode).toBe(402);
    expect(locked.json()).toMatchObject({
      code: 'feature_locked',
      plan: 'website',
    });
    expect(
      (await check((await postgres.seedOrganization()).orgId, 'billing'))
        .statusCode,
    ).toBe(403);
    vi.unstubAllEnvs();
  }, 30000);
  it('bootstraps a provider-verified identity once and persists account preferences', async () => {
    const headers = bearer(identity.sub);
    expect(
      (await bootstrap(headers, { email: 'untrusted@example.invalid' }))
        .statusCode,
    ).toBe(400);
    const first = await bootstrap(headers);
    expect(first.statusCode).toBe(200);
    const row = accountViewSchema.parse(first.json());
    expect(row.email).toBe(identity.email);
    const second = accountViewSchema.parse((await bootstrap(headers)).json());
    expect(second.id).toBe(row.id);
    const update = await app.inject({
      method: 'PATCH',
      url: '/v1/me',
      headers,
      payload: { locale: 'hi-IN', theme: 'light', timezone: 'Asia/Kolkata' },
    });
    expect(update.statusCode).toBe(200);
    const account = await app.inject({ method: 'GET', url: '/v1/me', headers });
    expect(accountViewSchema.parse(account.json())).toMatchObject({
      id: row.id,
      locale: 'hi-IN',
      theme: 'light',
      memberships: [],
    });
  });
  it.each([
    [
      'wrong pool',
      { iss: 'https://cognito-idp.ap-south-1.amazonaws.com/ap-south-1_Other' },
    ],
    ['wrong app', { client_id: 'differentclient' }],
    ['ID token', { token_use: 'id' }],
    ['expired', { exp: now() - 15 }],
    ['missing expiry', { exp: undefined }],
    ['old authentication', { auth_time: now() - 30 * 24 * 3600 - 1 }],
    // Construct this claim when the test runs. The preceding integration tests
    // may take longer than two minutes on a busy runner.
    ['future authentication', () => ({ auth_time: now() + 120 })],
    ['missing scope', { scope: 'openid email' }],
  ] as const)('rejects %s before contacting Cognito', async (_name, claims) => {
    const res = await bootstrap(
      bearer(identity.sub, typeof claims === 'function' ? claims() : claims),
    );
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(calls).toEqual([]);
  });
  it('rejects a signature made with a different RSA key', async () => {
    expect(
      (await bootstrap(bearer(identity.sub, {}, other.privateKey))).statusCode,
    ).toBe(401);
    expect(calls).toEqual([]);
  });
  it('asks Cognito about a token at most once a minute', async () => {
    const headers = bearer(identity.sub, { jti: randomUUID() });
    expect((await bootstrap(headers)).statusCode).toBe(200);
    expect(
      (await app.inject({ method: 'GET', url: '/v1/me', headers })).statusCode,
    ).toBe(200);
    expect(calls.filter((c) => c === 'get')).toHaveLength(1);
    // A minute later the next request asks again and sees the revocation.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 61_000);
      revoked = true;
      expect(
        (await app.inject({ method: 'GET', url: '/v1/me', headers }))
          .statusCode,
      ).toBe(401);
    } finally {
      vi.useRealTimers();
    }
    expect(calls.filter((c) => c === 'get')).toHaveLength(2);
  });
  it('rejects unverified email and subject mismatch', async () => {
    identity.verified = false;
    expect((await bootstrap()).statusCode).toBe(403);
    identity.verified = true;
    expect((await bootstrap(bearer(randomUUID()))).statusCode).toBe(403);
  });
  it('enforces recent sign-in on sensitive actions and records a confirmed step-up', async () => {
    const old = bearer(identity.sub, { auth_time: now() - 400 });
    expect((await bootstrap(old)).statusCode).toBe(200);
    const refused = await app.inject({
      method: 'DELETE',
      url: '/v1/me',
      headers: old,
    });
    expect(refused.statusCode).toBe(401);
    expect(refused.json()).toMatchObject({
      code: 'STEP_UP_REQUIRED',
      returnTo: '/account',
    });
    expect(calls).not.toContain('delete');
    expect((await bootstrap(old, { stepUp: true })).statusCode).toBe(401);
    const fresh = await bootstrap(bearer(identity.sub), { stepUp: true });
    expect(
      accountViewSchema.parse(fresh.json()).securityEvents.map((e) => e.type),
    ).toContain('step_up');
  });
  it('lists blocking organizations and preserves the sole owner and Cognito user', async () => {
    const owner = await postgres.seedOrganization();
    const registered = makeUser(owner.userId);
    identity = {
      sub: registered.cognitoSub,
      email: registered.email,
      verified: true,
    };
    const response = await app.inject({
      method: 'DELETE',
      url: '/v1/me',
      headers: bearer(identity.sub),
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: 'ACCOUNT_SOLE_OWNER',
      organizations: [{ slug: 'org-' + owner.orgId }],
    });
    expect(calls).not.toContain('delete');
  });
  it.each([false, true])(
    'anonymizes locally before deleting upstream (upstream failure %s)',
    async (failed) => {
      const headers = bearer(identity.sub);
      expect((await bootstrap(headers)).statusCode).toBe(200);
      rejectDeletion = failed;
      const response = await app.inject({
        method: 'DELETE',
        url: '/v1/me',
        headers,
      });
      expect(response.statusCode).toBe(failed ? 202 : 204);
      expect(calls).toContain('delete');
      expect(
        (await app.inject({ method: 'GET', url: '/v1/me', headers }))
          .statusCode,
      ).toBe(410);
      expect((await bootstrap(headers)).statusCode).toBe(410);
    },
  );
  it('manages passkeys, logs security events, and rejects a globally revoked login', async () => {
    const headers = bearer(identity.sub);
    expect((await bootstrap(headers)).statusCode).toBe(200);
    const list = await app.inject({
      method: 'GET',
      url: '/v1/me/passkeys',
      headers,
    });
    expect(list.json()).toEqual({
      passkeys: [
        {
          credentialId: 'fixture',
          friendlyName: 'Test passkey',
          createdAt: new Date(0).toISOString(),
        },
      ],
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/me/passkeys/start',
          headers,
        })
      ).json(),
    ).toMatchObject({ challenge: 'fixture' });
    const credential = {
      id: 'abcd',
      rawId: 'abcd',
      type: 'public-key',
      response: { attestationObject: 'abcd', clientDataJSON: 'abcd' },
      clientExtensionResults: {},
    };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/me/passkeys/complete',
          payload: { credential },
          headers,
        })
      ).statusCode,
    ).toBe(204);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/v1/me/passkeys/abcd',
          headers,
        })
      ).statusCode,
    ).toBe(204);
    expect(
      (await app.inject({ method: 'POST', url: '/v1/me/sign-out', headers }))
        .statusCode,
    ).toBe(204);
    const view = accountViewSchema.parse(
      (await app.inject({ method: 'GET', url: '/v1/me', headers })).json(),
    );
    expect(view.securityEvents.map((e) => e.type)).toEqual(
      expect.arrayContaining(['passkey_added', 'passkey_removed', 'sign_out']),
    );
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/me/global-sign-out',
          headers,
        })
      ).statusCode,
    ).toBe(204);
    expect(
      (await app.inject({ method: 'GET', url: '/v1/me', headers })).statusCode,
    ).toBe(401);
  });
  it('allows a newly signed-in user to create a free organization with owner role and 14-day trial access', async () => {
    const platform = await postgres.seedOrganization();
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const headers = bearer(identity.sub);
    expect((await bootstrap(headers)).statusCode).toBe(200);

    const invalid = await app.inject({
      method: 'POST',
      url: '/v1/me/organizations',
      headers,
      payload: { name: '   ' },
    });
    expect(invalid.statusCode).toBe(400);

    const slug = 'kesar-' + randomUUID().slice(0, 8);
    const createdRes = await app.inject({
      method: 'POST',
      url: '/v1/me/organizations',
      headers,
      payload: { name: 'Kesar Jewels', slug },
    });
    expect(createdRes.statusCode).toBe(201);
    const created = organizationCreatedSchema.parse(createdRes.json());
    expect(created.organization).toMatchObject({
      slug,
      name: 'Kesar Jewels',
      role: 'owner',
      plan: 'free',
    });
    expect(created.account.memberships).toContainEqual(created.organization);

    const duplicate = await app.inject({
      method: 'POST',
      url: '/v1/me/organizations',
      headers,
      payload: { name: 'Kesar Copy', slug },
    });
    expect(duplicate.statusCode).toBe(409);
    // One account = one shop: a second shop is refused before the slug is checked.
    expect(duplicate.json()).toMatchObject({ code: 'SHOP_ALREADY_OWNED' });
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/v1/me/shop',
          headers,
        })
      ).json(),
    ).toEqual({ id: created.organization.id });

    const accessRes = await app.inject({
      method: 'GET',
      url: '/v1/me/access',
      headers,
    });
    expect(accessRes.statusCode).toBe(200);
    const access = membership.parse(accessRes.json());
    expect(access.shops).toHaveLength(1);
    expect(access.shops[0]).toMatchObject({
      id: created.organization.id,
      name: 'Kesar Jewels',
      status: 'trial',
      owner: true,
    });
    expect(access.shops[0]?.days).toBeGreaterThanOrEqual(13);
    expect(access.shops[0]?.features.sort()).toEqual([
      'ai_labels',
      'billing',
      'catalogue_stock',
      'erp',
      'website_retail',
    ]);
  });

  it('one book: billing details give every shop an ERP company and store', async () => {
    const platform = await postgres.seedOrganization(),
      shop = (await postgres.seedOrganization()).orgId;
    vi.stubEnv('NEWVORA_ORG_ID', platform.orgId);
    const headers = bearer(identity.sub),
      actor = accountViewSchema.parse((await bootstrap(headers)).json());
    await postgres.addShopMember(shop, actor.id, 'owner');
    const call = async (payload: Record<string, unknown>) => {
      const r = await app.inject({
        method: 'POST',
        url: '/v1/me/billing/' + shop,
        headers: { ...headers, 'idempotency-key': randomUUID() },
        payload,
      });
      expect(r.statusCode, r.body.slice(0, 200)).toBe(200);
      return r.json();
    };
    const book = () =>
      db.withTenant({ orgId: shop, userId: actor.id }, async (tx) => ({
        units: (
          await tx.execute(
            sql`select code,legal_name,gstin,state_code,gst_scheme from erp_org_unit`,
          )
        ).rows,
        sites: (
          await tx.execute(sql`select code,kind,state_code from erp_site`)
        ).rows,
        accounts: Number(
          (await tx.execute(sql`select count(*) n from erp_account`)).rows[0]
            ?.n,
        ),
        series: (
          await tx.execute(
            sql`select doc_type,prefix from erp_number_series order by doc_type`,
          )
        ).rows,
      }));
    const config = (await call({ action: 'view' })).config;
    // No state and no GSTIN yet: settings save, the book waits.
    await call({
      action: 'settings',
      version: 0,
      config: {
        ...config,
        seller: { ...config.seller, name: 'Ganesh Sarees' },
      },
    });
    expect((await book()).units).toEqual([]);
    // With a GSTIN the company and store are made, once.
    for (const version of [1, 2])
      await call({
        action: 'settings',
        version,
        config: {
          ...config,
          seller: {
            ...config.seller,
            name: 'Ganesh Sarees',
            state: '27',
            gstin: '27AAPFU0939F1ZV',
          },
        },
      });
    const made = await book();
    expect(made.units).toEqual([
      {
        code: 'MAIN',
        legal_name: 'Ganesh Sarees',
        gstin: '27AAPFU0939F1ZV',
        state_code: '27',
        gst_scheme: 'regular',
      },
    ]);
    expect(made.sites).toEqual([
      { code: 'SHOP1', kind: 'store_coco', state_code: '27' },
    ]);
    expect(made.accounts).toBeGreaterThan(10);
    expect(made.series.map((s) => s.doc_type)).toEqual([
      'credit_note',
      'pos_bill',
    ]);
  });
});

it('accepts the exact 300-second step-up boundary', () => {
  expect(() => requireRecentAuth({ auth_time: 100 }, 300, 400)).not.toThrow();
  expect(() => requireRecentAuth({ auth_time: 100 }, 300, 401)).toThrow(
    'STEP_UP_REQUIRED',
  );
});
