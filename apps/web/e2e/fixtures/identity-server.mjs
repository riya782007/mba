// Playwright starts this process only on loopback. It stands in for managed
// login, the token service, and the account API; application code never imports it.
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

const issuer = 'http://127.0.0.1:3101';
const web = 'http://localhost:3100';
const client = 'mba-browser-test';
const { privateKey, publicKey } = await generateKeyPair('RS256');
const kid = randomUUID();
const jwk = { ...(await exportJWK(publicKey)), alg: 'RS256', use: 'sig', kid };
const accounts = new Map(),
  challenges = new Map(),
  codes = new Map();
const accessTokens = new Map(),
  refreshTokens = new Map();
const stockCounts = [];
const opaque = () => randomBytes(32).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);
// The item import plan comes from the real engine against the fixture master.
const {
  briefFacts,
  buildDashboard,
  catalogueRows,
  dashboardPeriod,
  checkLoyaltyRule,
  reconcile2B,
  costSheet,
  maxRedeem,
  profileShoppers,
  planFranchiseSale,
  planItemImport,
  planOpeningStock,
  buildPurchasePlan,
  planSisSale,
  planStockCount,
  rateFor,
  settleTenders,
  setupGuide,
  breachState,
  checkBreach,
  checkStepTime,
} = createRequire(import.meta.url)('@mba/erp-core');

/** Pieces (in thousandths) of each item at a site, for the bins card. */
const BIN_ON_HAND = 12000;
const SALESPEOPLE = [
  {
    id: '99999999-9999-4999-8999-999999999901',
    code: 'RK',
    name: 'Ravi Kumar',
    active: true,
  },
];
function json(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
}
async function body(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}
function identity(req, res) {
  const id = req.headers.cookie
    ?.split('; ')
    .find((c) => c.startsWith('test-actor='))
    ?.slice('test-actor='.length);
  if (accounts.has(id)) return accounts.get(id);
  const sub = randomUUID();
  const account = {
    sub,
    profile: null,
    lifetime: 900,
    rotations: 0,
    revocations: 0,
    lastExp: 0,
    lastAccess: '',
    lastRefresh: '',
  };
  accounts.set(sub, account);
  res.setHeader(
    'set-cookie',
    'test-actor=' + sub + '; HttpOnly; SameSite=Lax; Path=/',
  );
  return account;
}
function event(profile, type) {
  profile.securityEvents.unshift({
    id: randomUUID(),
    type,
    createdAt: new Date().toISOString(),
    ip: null,
    userAgent: null,
  });
}
async function issue(actor, authTime, nonce) {
  const exp = now() + actor.lifetime;
  const sign = (claims) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid })
      .setIssuer(issuer)
      .setSubject(actor.sub)
      .setIssuedAt()
      .setExpirationTime(exp)
      .setJti(randomUUID())
      .sign(privateKey);
  const access = await sign({
    token_use: 'access',
    client_id: client,
    auth_time: authTime,
  });
  const refresh = 'pw-refresh-' + opaque();
  refreshTokens.set(refresh, { actor, authTime });
  accessTokens.set(access, { actor, exp });
  Object.assign(actor, {
    lastAccess: access,
    lastRefresh: refresh,
    lastExp: exp,
  });
  const result = {
    token_type: 'Bearer',
    access_token: access,
    refresh_token: refresh,
    expires_in: actor.lifetime,
  };
  if (nonce)
    result.id_token = await sign({
      token_use: 'id',
      aud: client,
      nonce,
      auth_time: authTime,
    });
  return result;
}

async function route(req, res) {
  res.setHeader('cache-control', 'no-store');
  const url = new URL(req.url, issuer),
    path = url.pathname,
    params = url.searchParams;
  if (path === '/health') return json(res, 200, { status: 'ok' });
  if (path === '/.well-known/jwks.json') return json(res, 200, { keys: [jwk] });
  if (
    path.startsWith('/test/') &&
    req.headers['x-playwright-fixture'] === '1'
  ) {
    // This test-only control is scoped by the cookie of this browser context.
    const actor = identity(req, res);
    if (path === '/test/staff') actor.staff = true;
    if (path === '/test/erp') actor.erp = true;
    if (path === '/test/short-lived' && req.method === 'POST')
      actor.lifetime = 5;
    if (path === '/test/revoke' && req.method === 'POST') {
      for (const [token, grant] of refreshTokens)
        if (grant.actor === actor) refreshTokens.delete(token);
    }
    return json(res, 200, {
      rotations: actor.rotations,
      revocations: actor.revocations,
      expires: actor.lastExp,
      currentRefresh: actor.lastRefresh,
      currentAccess: actor.lastAccess,
    });
  }
  if (
    (path === '/oauth2/authorize' || path === '/signup') &&
    req.method === 'GET'
  ) {
    if (
      params.get('client_id') !== client ||
      params.get('redirect_uri') !== web + '/auth/callback' ||
      params.get('response_type') !== 'code' ||
      params.get('code_challenge_method') !== 'S256' ||
      !params.get('code_challenge') ||
      !params.get('state') ||
      !params.get('nonce')
    ) {
      return json(res, 400, { error: 'invalid_request' });
    }
    const id = opaque(),
      otp = String(randomInt(100000, 1000000)),
      actor = identity(req, res);
    challenges.set(id, {
      actor,
      otp,
      challenge: params.get('code_challenge'),
      state: params.get('state'),
      nonce: params.get('nonce'),
    });
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(
      '<html lang="en"><head><title>Test identity provider</title></head><body><main><h1>Verify your test sign-in</h1><p>Simulated email code <output id="test-code">' +
        otp +
        '</output></p><form method="post" action="/confirm"><input type="hidden" name="challenge" value="' +
        id +
        '"><label>Email code<input name="otp" autocomplete="one-time-code" required></label><button>Verify code</button></form></main></body></html>',
    );
  }
  if (path === '/confirm' && req.method === 'POST') {
    const form = new URLSearchParams(await body(req)),
      id = form.get('challenge'),
      flow = challenges.get(id);
    if (
      !flow ||
      identity(req, res) !== flow.actor ||
      flow.otp !== form.get('otp')
    )
      return json(res, 400, { error: 'invalid_code' });
    challenges.delete(id);
    const code = opaque();
    codes.set(code, flow);
    const callback = new URL('/auth/callback', web);
    callback.search = new URLSearchParams({
      code,
      state: flow.state,
    }).toString();
    res.writeHead(303, { location: callback.href });
    return res.end();
  }
  if (path === '/oauth2/token' && req.method === 'POST') {
    const form = new URLSearchParams(await body(req));
    if (form.get('client_id') !== client)
      return json(res, 400, { error: 'invalid_client' });
    if (form.get('grant_type') === 'authorization_code') {
      const code = form.get('code'),
        grant = codes.get(code);
      codes.delete(code);
      if (
        !grant ||
        form.get('redirect_uri') !== web + '/auth/callback' ||
        createHash('sha256')
          .update(form.get('code_verifier') ?? '')
          .digest('base64url') !== grant.challenge
      )
        return json(res, 400, { error: 'invalid_grant' });
      return json(res, 200, await issue(grant.actor, now(), grant.nonce));
    }
    const refresh = form.get('refresh_token'),
      grant = refreshTokens.get(refresh);
    if (form.get('grant_type') !== 'refresh_token' || !grant)
      return json(res, 400, { error: 'invalid_grant' });
    refreshTokens.delete(refresh);
    grant.actor.rotations++;
    return json(res, 200, await issue(grant.actor, grant.authTime));
  }
  if (path === '/oauth2/revoke' && req.method === 'POST') {
    const form = new URLSearchParams(await body(req));
    if (form.get('client_id') !== client)
      return json(res, 400, { error: 'invalid_client' });
    const token = form.get('token'),
      grant = refreshTokens.get(token);
    if (grant) {
      grant.actor.revocations++;
      refreshTokens.delete(token);
    }
    return json(res, 200, {});
  }
  if (path === '/logout') {
    res.writeHead(303, { location: web + '/' });
    return res.end();
  }
  if (path === '/v1/storefront') {
    const { default: labels } =
      await import('../../../api/test/label-browser.cjs');
    const [status, payload] = await labels.public(
      req.headers,
      JSON.parse(await body(req)),
    );
    return json(res, status, payload);
  }
  if (path === '/v1/me' || path.startsWith('/v1/me/')) {
    const grant = accessTokens.get(
      req.headers.authorization?.replace(/^Bearer /, ''),
    );
    if (!grant || grant.exp <= now())
      return json(res, 401, { status: 401, code: 'LOGIN_REQUIRED' });
    const actor = grant.actor;
    if (
      path.startsWith('/v1/me/website/') ||
      path.startsWith('/v1/me/catalogue/') ||
      path.startsWith('/v1/me/labels/') ||
      path.startsWith('/v1/me/billing/')
    ) {
      const { default: labels } =
        await import('../../../api/test/label-browser.cjs');
      const [status, payload] = await labels(
        actor.sub,
        path.split('/').pop(),
        JSON.parse(await body(req)),
        req.headers['idempotency-key'],
        path.split('/')[3],
      );
      return json(res, status, payload);
    }
    if (path.startsWith('/v1/me/erp/') && req.method === 'POST') {
      const x = JSON.parse(await body(req));
      if (!actor.erp)
        return json(res, 402, {
          status: 402,
          code: 'feature_locked',
          plan: 'erp',
        });
      const unit = {
        id: '11111111-1111-4111-8111-111111111111',
        code: 'MH',
        legalName: 'Kapda Chain Pvt Ltd',
        gstin: '27AAPFU0939F1ZV',
        stateCode: '27',
        address: null,
        version: 1,
      };
      const sites = [
        [
          '22222222-2222-4222-8222-222222222221',
          'WH1',
          'Bhiwandi Warehouse',
          'warehouse',
        ],
        [
          '22222222-2222-4222-8222-222222222222',
          'MUM1',
          'Andheri West',
          'store_coco',
        ],
        [
          '22222222-2222-4222-8222-222222222223',
          'MUM2',
          'Phoenix Palladium',
          'shop_in_shop',
        ],
        [
          '22222222-2222-4222-8222-222222222224',
          'NSK1',
          'Nashik Franchise',
          'unmanaged',
        ],
      ].map(([id, code, name, kind]) => ({
        id,
        unit: unit.id,
        code,
        name,
        kind,
        stateCode: '27',
        city: 'Mumbai',
        active: true,
        policy: { negativeStock: false, maxManualDiscountBp: 1000 },
        version: 1,
      }));
      const vendors = [
        {
          id: '33333333-3333-4333-8333-333333333331',
          code: 'TK',
          name: 'Tiruppur Knits',
          gstin: null,
          stateCode: '33',
          paymentDays: 45,
          active: true,
          version: 1,
        },
        {
          id: '33333333-3333-4333-8333-333333333332',
          code: 'SD',
          name: 'Surat Denim House',
          gstin: null,
          stateCode: '24',
          paymentDays: 30,
          active: true,
          version: 1,
        },
      ];
      const chart = [
        ['1100', 'Cash in hand', 'asset', 'CASH', true],
        ['1110', 'Bank', 'asset', 'BANK', true],
        ['1200', 'Inventory', 'asset', 'INVENTORY', false],
        ['1210', 'Goods in transit', 'asset', 'GOODS_IN_TRANSIT', false],
        ['1300', 'Input CGST', 'asset', 'GST_IN_CGST', false],
        ['1301', 'Input SGST', 'asset', 'GST_IN_SGST', false],
        ['1302', 'Input IGST', 'asset', 'GST_IN_IGST', false],
        [
          '2100',
          'Accounts payable (vendors)',
          'liability',
          'ACCOUNTS_PAYABLE',
          false,
        ],
        ['2110', 'Goods received not invoiced', 'liability', 'GRNI', false],
        ['2200', 'TDS payable', 'liability', 'TDS_PAYABLE', false],
        ['3000', "Owner's capital", 'equity', 'CAPITAL', false],
        ['4000', 'Sales', 'income', 'SALES', false],
        [
          '5100',
          'Purchase price variance',
          'expense',
          'PURCHASE_PRICE_VARIANCE',
          false,
        ],
        [
          '5200',
          'Stock shortage and damage',
          'expense',
          'STOCK_SHORTAGE',
          false,
        ],
        ['5900', 'Bank charges', 'expense', null, false],
      ].map(([code, name, kind, systemKey, isCash], i) => ({
        id: '77777777-7777-4777-8777-7777777777' + String(10 + i),
        code,
        name,
        kind,
        systemKey,
        isCash,
        active: true,
        version: 1,
      }));
      const item = (id, sku, size, colour) => ({
        id,
        sku,
        size,
        colour,
        style: 'Crew Neck Tee',
        hsn: '6109',
        mrp: 99900,
        wsp: 54000,
        barcode: null,
        rsp: 89900,
        active: true,
      });
      const items = [
        item(
          '44444444-4444-4444-8444-444444444441',
          'TEE101-M-BLACK',
          'M',
          'Black',
        ),
        item(
          '44444444-4444-4444-8444-444444444442',
          'TEE101-L-BLACK',
          'L',
          'Black',
        ),
        item(
          '44444444-4444-4444-8444-444444444443',
          'TEE101-M-OFFWHITE',
          'M',
          'Off White',
        ),
      ];
      switch (x.action) {
        case 'view':
          return json(res, 200, {
            units: [unit],
            sites,
            series: ['po', 'grc', 'transfer_out', 'sales_invoice'].map(
              (docType, i) => ({
                id: randomUUID(),
                unit: unit.id,
                docType,
                fiscalYear: '2026-27',
                prefix: 'MUM/2627/',
                width: 5,
                nextNo: [12, 31, 7, 1520][i],
              }),
            ),
            locks: [
              { unit: unit.id, module: 'finance', lockedThrough: '2026-11-30' },
            ],
            vendors,
            accounts: actor.erpFinance ? chart : [],
            finance: Boolean(actor.erpFinance),
            privacy: {
              notice:
                actor.erpPrivacy?.notice ??
                'We use your mobile number to send your bill, keep your points and, only if you agree, send offers. Ask the store to see, correct or erase it.',
              contact: actor.erpPrivacy?.contact ?? '',
            },
            role: 'owner',
            styles: 2,
          });
        case 'financeSetup':
          actor.erpFinance = true;
          return json(res, 200, { accounts: chart.length, posted: 7 });
        case 'trial': {
          const amounts = {
            CASH: 1000000,
            INVENTORY: 2700000,
            GST_IN_IGST: 15500,
            PURCHASE_PRICE_VARIANCE: 10000,
            STOCK_SHORTAGE: 30000,
            BANK: -200000,
            ACCOUNTS_PAYABLE: -125190,
            TDS_PAYABLE: -310,
            CAPITAL: -1000000,
            GRNI: -2430000,
          };
          const rows = chart.map((a) => {
            const v = amounts[a.systemKey] ?? 0;
            return {
              ...a,
              debit: String(Math.max(v, 0)),
              credit: String(Math.max(-v, 0)),
            };
          });
          return json(res, 200, {
            accounts: rows,
            debit: 3755500,
            credit: 3755500,
            profit: -40000,
            assets: 3515500,
            liabilities: 2555500,
            equity: 1000000,
          });
        }
        case 'uninvoiced':
          return json(res, 200, {
            grcs: [
              {
                id: randomUUID(),
                docNo: 'MUM/2627/00030',
                date: '2026-12-16',
                value: '1860000',
                vendorRef: 'TK/881',
                lines: [
                  {
                    id: randomUUID(),
                    sku: 'TEE101-M-BLACK',
                    hsn: '6109',
                    qty: 60000,
                    rate: 31000,
                    value: 1860000,
                  },
                ],
              },
            ],
          });
        case 'ledger':
          return json(res, 200, {
            opening: 0,
            lines: [
              {
                date: '2026-12-06',
                reference: 'PU/00001',
                narration: 'Vendor bill TK/2026/0042',
                debit: '0',
                credit: '325190',
                balance: '-325190',
                journal: randomUUID(),
              },
              {
                date: '2026-12-10',
                reference: 'PA/00001',
                narration: 'Paid by NEFT UTR123',
                debit: '200000',
                credit: '0',
                balance: '-125190',
                journal: randomUUID(),
              },
            ],
          });
        case 'styles':
          return json(res, 200, {
            styles: [
              {
                id: '55555555-5555-4555-8555-555555555551',
                code: 'TEE101',
                name: 'Crew Neck Tee',
                hsn: '6109',
                brand: 'Kapda',
                category: 'Tees',
                items: 12,
              },
              {
                id: '55555555-5555-4555-8555-555555555552',
                code: 'DNM220',
                name: 'Slim Fit Denim',
                hsn: '6203',
                brand: 'Kapda',
                category: 'Jeans',
                items: 18,
              },
            ],
          });
        case 'items':
          return json(res, 200, { items });
        case 'openingStock': {
          const plan = planOpeningStock(
            x.rows,
            items.map((i) => ({ ...i, uom: 'PCS' })),
            new Set(),
          );
          if (x.dryRun) return json(res, 200, { committed: false, ...plan });
          return json(res, 200, {
            committed: true,
            id: randomUUID(),
            summary: plan.summary,
          });
        }
        case 'restock': {
          // Andheri sold 28 black M tees in 28 days and holds 2; the warehouse
          // holds 5. Phoenix holds 3 off-white tees it has not sold.
          const plan = buildPurchasePlan(
            sites
              .filter(
                (s) => s.kind !== 'unmanaged' && (!x.unit || s.unit === x.unit),
              )
              .map((s) => ({
                id: s.id,
                code: s.code,
                unit: s.unit,
                sells: s.kind !== 'warehouse',
              })),
            [
              [sites[1].id, items[0], 28, 2, 2],
              [sites[2].id, items[1], 28, 21, 0],
              [sites[0].id, items[0], 0, 5, 0],
              [sites[2].id, items[2], 0, 3, 0],
              // A longer sales history includes slow sellers with ample cover.
              ...(x.windowDays === 365
                ? Array.from({ length: 50 }, (_, i) => [
                    sites[1].id,
                    {
                      id: 'season-' + i,
                      sku: 'SEASON-' + String(i).padStart(2, '0'),
                    },
                    1,
                    1,
                    0,
                  ])
                : []),
            ].map(([site, item, sold, onHand, ordered]) => ({
              site,
              item: item.id,
              style: item.id,
              sku: item.sku,
              size: item.size,
              colour: item.colour,
              ...(x.adjustForStockouts
                ? {
                    availableDays:
                      item === items[0]
                        ? Math.min(14, x.windowDays)
                        : x.windowDays,
                  }
                : {}),
              uom: 'PCS',
              sold: sold * 1000,
              onHand: onHand * 1000,
              onOrder: ordered * 1000,
              inTransit: ordered ? 1000 : 0,
              value: onHand * 30000,
            })),
            [
              ['LT', 'Local Tailor', 30000],
              ['WM', 'Western Mills', 32000],
            ].map(([code, name, rate]) => ({
              id: code,
              vendor: code,
              code,
              name,
              rate,
              from: '2026-11-01',
              item: items[0].id,
              style: null,
            })),
            {
              asOf: '2026-12-19',
              site: x.site,
              leadDays: x.leadDays,
              adjustForStockouts: x.adjustForStockouts,
              windowDays: x.windowDays ?? 28,
              coverDays: x.coverDays ?? 21,
            },
          );
          return json(res, 200, {
            asOf: '2026-12-19',
            from: new Date(
              Date.parse('2026-12-19') - ((x.windowDays ?? 28) - 1) * 86400000,
            )
              .toISOString()
              .slice(0, 10),
            ...plan,
          });
        }
        case 'stockCount': {
          // Books: 10 black M tees at ₹300 and 4 black L tees at ₹250.
          const book = new Map([
            [items[0].id, { qty: 10_000, value: 300_000 }],
            [items[1].id, { qty: 4_000, value: 100_000 }],
          ]);
          const plan = planStockCount(
            x.rows,
            items.map((i) => ({ ...i, uom: 'PCS' })),
            book,
            new Map(),
            { full: x.full, skus: new Map(items.map((i) => [i.id, i.sku])) },
          );
          if (x.dryRun) return json(res, 200, { committed: false, ...plan });
          stockCounts.unshift({
            id: randomUUID(),
            date: x.date,
            site: sites.find((s) => s.id === x.site)?.code ?? 'WH1',
            full: x.full,
            note: x.note ?? null,
            lines: plan.lines.length,
            shortValue: String(plan.summary.shortValue),
            excessValue: String(plan.summary.excessValue),
          });
          return json(res, 200, {
            committed: true,
            id: stockCounts[0].id,
            summary: plan.summary,
          });
        }
        case 'stockCounts':
          return json(res, 200, { counts: stockCounts });
        case 'sisTerms':
          return json(res, 200, {
            terms: [
              {
                id: randomUUID(),
                site: sites[2].id,
                siteCode: 'MUM2',
                siteName: 'Phoenix Palladium',
                customer: '88888888-8888-4888-8888-888888888881',
                customerName: 'Bengaluru Traders',
                marginBp: 2500,
                from: '2026-12-01',
              },
            ],
          });
        case 'sisTerm':
          return json(res, 200, { id: randomUUID() });
        case 'sisSales':
          return json(res, 200, { sales: [] });
        case 'franchiseSales':
          return json(res, 200, { sales: [] });
        case 'franchiseSale': {
          const plan = planFranchiseSale(
            x.rows,
            items.map((i) => ({ ...i, uom: 'PCS' })),
          );
          if (x.dryRun) return json(res, 200, { committed: false, ...plan });
          return json(res, 200, {
            committed: true,
            id: randomUUID(),
            summary: plan.summary,
          });
        }
        case 'sisSale': {
          const plan = planSisSale(
            x.rows,
            items.map((i) => ({ ...i, uom: 'PCS' })),
            new Map(items.map((i) => [i.id, 10_000])),
            {
              marginBp: 2500,
              date: x.to,
              supplierState: '27',
              placeOfSupply: '29',
            },
          );
          if (x.dryRun)
            return json(res, 200, {
              committed: false,
              marginBp: 2500,
              ...plan,
            });
          return json(res, 200, {
            committed: true,
            id: randomUUID(),
            invoice: { docNo: 'INV/00033', total: 134900 },
            summary: plan.summary,
          });
        }
        case 'importItems': {
          const plan = planItemImport(x.rows, {
            styles: [
              {
                code: 'TEE101',
                name: 'Crew Neck Tee',
                hsn: '6109',
                uom: 'PCS',
                department: null,
                category: 'Tees',
                brand: 'Kapda',
              },
            ],
            items: [
              {
                styleCode: 'TEE101',
                size: 'M',
                colour: 'Black',
                sku: 'TEE101-M-BLACK',
                barcode: null,
              },
            ],
          });
          if (x.dryRun) return json(res, 200, { committed: false, ...plan });
          if (plan.summary.errors)
            return json(res, 422, { status: 422, code: 'IMPORT_HAS_ERRORS' });
          actor.erpImported = plan.summary;
          return json(res, 200, { committed: true, summary: plan.summary });
        }
        // One item list: two shop items from supplier bills; the second
        // article clashes with the first item's colour and is listed.
        case 'catalogueImport': {
          if (!x.hsn)
            return json(res, 422, {
              status: 422,
              code: 'DEFAULT_HSN_REQUIRED',
            });
          const variants = [
            {
              variant: 'v1',
              product: 'p1',
              article: 'KND-101',
              name: 'Kundan Choker',
              unit: 'piece',
              size: '',
              colour: 'gold',
              sku: 'KND101G',
              rate: 29900,
            },
            {
              variant: 'v2',
              product: 'p1',
              article: 'KND-101',
              name: 'Kundan Choker',
              unit: 'piece',
              size: '',
              colour: 'gold',
              sku: 'KND101X',
              rate: 29900,
            },
            {
              variant: 'v3',
              product: 'p2',
              article: 'ER-204',
              name: 'Pearl Drop',
              unit: 'pair',
              size: '',
              colour: 'pearl',
              sku: 'ER204P',
              rate: 19900,
            },
          ];
          const plan = planItemImport(catalogueRows(variants, x.hsn), {
            styles: [],
            items: [],
          });
          const failed = new Set(
            plan.results
              .filter((r) => r.status === 'error')
              .map((r) => r.styleCode),
          );
          const newItems = plan.newItems.filter(
            (i) => !failed.has(i.styleCode),
          ).length;
          const summary = { ...plan.summary, newItems };
          const results = plan.results
            .filter((r) => r.errors.length)
            .map((r) => ({
              ...r,
              article: variants[r.line - 2].article,
              name: variants[r.line - 2].name,
            }));
          if (x.dryRun)
            return json(res, 200, {
              committed: false,
              waiting: 3,
              hsn: x.hsn,
              summary,
              results,
            });
          return json(res, 200, {
            committed: true,
            waiting: 2,
            hsn: x.hsn,
            summary: { ...summary, linked: 0, notLinked: 0 },
            results,
          });
        }
        // Loyalty, per browser context: rules saved from the settings screen;
        // the counter customer holds 120 points at ₹1, and 40 more that ran
        // out and wait to be closed.
        case 'loyaltyRule': {
          try {
            checkLoyaltyRule(x);
          } catch (e) {
            return json(res, 422, { status: 422, code: e.code });
          }
          const rule = {
            id: randomUUID(),
            from: x.from,
            pointsPer100: x.pointsPer100,
            pointValue: x.pointValue,
            expiryDays: x.expiryDays,
            minRedeem: x.minRedeem ?? 0,
            maxRedeemBp: x.maxRedeemBp ?? 10000,
          };
          (actor.loyaltyRules ??= []).unshift(rule);
          return json(res, 200, rule);
        }
        case 'loyaltyProgram':
          return json(res, 200, {
            today: '2026-12-19',
            current: actor.loyaltyRules?.[0] ?? null,
            rules: actor.loyaltyRules ?? [],
            outstanding: actor.loyaltyRules?.length
              ? [
                  {
                    unit: unit.id,
                    code: 'MH',
                    name: 'Northwind Apparel LLP',
                    members: 1,
                    points: '120',
                    value: '12000',
                    expiredPoints: String(actor.loyaltyExpired ?? 40),
                    expiredValue: String((actor.loyaltyExpired ?? 40) * 100),
                  },
                ]
              : [],
          });
        case 'loyaltyExpire': {
          const points = actor.loyaltyExpired ?? 40;
          actor.loyaltyExpired = 0;
          return json(res, 200, {
            asOf: '2026-12-19',
            lots: points ? 1 : 0,
            points,
            value: points * 100,
          });
        }
        case 'loyalty': {
          const rule = actor.loyaltyRules?.[0];
          const lots = [
            {
              id: 'lot-1',
              earned: '2026-12-01',
              expires: '2026-12-31',
              points: 120,
              pointValue: 100,
            },
          ];
          return json(res, 200, {
            phone: x.phone,
            program: rule ?? null,
            points: 120,
            value: 12000,
            expiringSoon: 120,
            max: rule
              ? maxRedeem(rule, lots, x.payable ?? 0, '2026-12-19')
              : { points: 0, amount: 0 },
            history: [],
          });
        }
        // Store customers: a regular, a lapsed and a new shopper.
        case 'shoppers': {
          const consent = (actor.shopperConsent ??= { 9876543210: true });
          const erased = (actor.shopperErased ??= []);
          const plan = profileShoppers(
            [
              {
                phone: '9876543210',
                name: 'Asha',
                bills: 4,
                returns: 1,
                spend: 575200,
                first: '2026-08-02',
                last: '2026-12-17',
                points: 120,
              },
              {
                phone: '9812345678',
                name: null,
                bills: 2,
                returns: 0,
                spend: 179800,
                first: '2026-03-01',
                last: '2026-07-10',
                points: 0,
              },
              {
                phone: '9900011122',
                name: 'Ravi',
                bills: 1,
                returns: 0,
                spend: 89900,
                first: '2026-12-15',
                last: '2026-12-15',
                points: 4,
              },
            ]
              .filter((r) => !erased.includes(r.phone))
              .map((r) => ({ ...r, store: 'MUM1' })),
            '2026-12-20',
          );
          const q = (x.q ?? '').toLowerCase();
          const picked = plan.shoppers
            .map((r) => ({ ...r, consent: consent[r.phone] ?? null }))
            .filter(
              (r) =>
                (!x.consented || r.consent === true) &&
                (!q ||
                  r.phone.includes(q) ||
                  (r.name ?? '').toLowerCase().includes(q)) &&
                (!x.group || (x.group === 'top' ? r.top : r.group === x.group)),
            );
          return json(res, 200, {
            asOf: '2026-12-20',
            lapseDays: 90,
            summary: plan.summary,
            matched: picked.length,
            truncated: false,
            shoppers: picked,
          });
        }
        case 'shopperConsent':
          (actor.shopperConsent ??= { 9876543210: true })[x.phone] = x.granted;
          return json(res, 200, { phone: x.phone, granted: x.granted });
        case 'shopperErase':
          if (x.confirm !== x.phone)
            return json(res, 400, { code: 'CONFIRM_DOES_NOT_MATCH' });
          (actor.shopperErased ??= []).push(x.phone);
          if (x.request) {
            const r = (actor.erpRequests ?? []).find((q) => q.id === x.request);
            if (r)
              Object.assign(r, {
                status: 'done',
                state: 'done',
                phone: null,
                outcome: 'Erased: number removed from 2 bills',
              });
          }
          return json(res, 200, { bills: 2, points: 0, value: 0 });
        case 'shopper': {
          const granted = (actor.shopperConsent ??= { 9876543210: true })[
            x.phone
          ];
          return json(res, 200, {
            phone: x.phone,
            consent:
              granted === undefined
                ? []
                : [
                    {
                      granted,
                      source: 'office',
                      at: '2026-12-20T10:00:00.000Z',
                      site: null,
                    },
                  ],
            profile: null,
            points: [{ unit: 'MH', points: 120, value: 12000 }],
            bills: [
              {
                no: 'MB/00042',
                date: '2026-12-17',
                siteName: 'Andheri',
                payable: 143800,
              },
            ],
          });
        }
        case 'voucherSell':
          return json(res, 200, {
            id: randomUUID(),
            code: 'GVK7M2Q9X4PA',
            value: x.value,
            expiresOn: '2027-12-17',
          });
        case 'voucher':
          return json(res, 200, {
            code: x.code,
            value: '50000',
            balance: '50000',
            soldOn: '2026-12-17',
            expiresOn: '2027-12-17',
          });
        case 'staff':
          return json(res, 200, {
            staff: [
              {
                id: actor.id ?? randomUUID(),
                name: 'Owner',
                email: 'owner@example.com',
                role: 'owner',
                sites: [],
              },
              {
                id: '66666666-6666-4666-8666-666666666661',
                name: 'Priya (cashier)',
                email: 'priya@example.com',
                role: 'member',
                sites: actor.erpAccess ?? [],
              },
            ],
          });
        case 'siteAccess':
          actor.erpAccess = x.sites;
          return json(res, 200, { user: x.user, sites: x.sites });
        case 'brs':
          return json(res, 200, {
            asOf: x.asOf,
            bookBalance: -200250,
            bankBalance: 799750,
            notInBank: [
              {
                id: randomUUID(),
                date: '2026-12-02',
                amount: -1000000,
                ref: 'REV',
                narration: 'Reversal of capital',
              },
            ],
            notInBooks:
              !actor.erpBankLine || actor.erpBanked
                ? []
                : [
                    {
                      id: actor.erpBankLine,
                      date: '2026-12-31',
                      amount: -250,
                      ref: null,
                      description: 'Account charges',
                    },
                  ],
          });
        case 'bankImport':
          // The same statement line keeps its ID across reconciliation reads.
          actor.erpBankLine ??= randomUUID();
          return json(res, 200, { added: x.lines.length, skipped: 0 });
        case 'bankAutoMatch':
          return json(res, 200, { matched: 2, left: 1 });
        case 'bankBook':
          if (
            !actor.erpBankLine ||
            actor.erpBanked ||
            x.bankLine !== actor.erpBankLine ||
            x.against !== chart.find((a) => a.code === '5900')?.id
          )
            return json(res, 422, {
              status: 422,
              code: 'INVALID_TEST_BOOKING',
            });
          actor.erpBanked = true;
          return json(res, 200, { ok: true });
        case 'bankMatch':
          actor.erpBanked = true;
          return json(res, 200, { ok: true });
        case 'purchaseBills':
          return json(res, 200, {
            bills: [
              {
                id: randomUUID(),
                docNo: 'PI/00001',
                date: '2026-12-06',
                vendorNo: 'TK/2026/0042',
                vendor: 'Tiruppur Knits',
                total: 325500,
                returned: 0,
              },
            ],
          });
        case 'billLines':
          return json(res, 200, {
            lines: [
              {
                id: randomUUID(),
                sku: items[0].sku,
                qty: 10000,
                rate: 31000,
                taxable: 310000,
                taxBp: 500,
                returned: 0,
              },
            ],
          });
        case 'purchaseReturn':
          return json(res, 200, {
            id: randomUUID(),
            docNo: 'DN/00001',
            total: 65100,
            tds: 62,
            cost: 60000,
          });
        case 'yearClose':
          return json(res, 200, {
            profit: 4201181,
            lockedThrough: '2027-03-31',
          });
        // One book: no seller state in these fixtures, so nothing is made.
        case 'provision':
          return json(res, 200, { status: 'needs_state' });
        // Home: today's sales, cash, dues and what is waiting.
        case 'today':
          return json(res, 200, {
            today: '2026-12-26',
            bills: 14,
            returns: 1,
            sales: 12345600,
            yesterday: 10000000,
            cash: 4500000,
            receivable: 23400000,
            payable: 8800000,
            waiting: {
              openDays: 1,
              draftOrders: 2,
              failedSales: 0,
              myTasks: 0,
            },
            stores: [
              { code: 'MUM1', name: 'Andheri', bills: 9, sales: 8345600 },
              { code: 'PUN1', name: 'Kothrud', bills: 5, sales: 4000000 },
            ],
          });
        case 'dashboardBrief':
        case 'report': {
          if (x.action === 'dashboardBrief' || x.kind === 'dashboard') {
            const period = dashboardPeriod(x.from, x.to);
            if (x.from === '2020-01-01') {
              const empty = buildDashboard(period, {
                daily: [],
                stock: [],
                locations: [],
                accounts: {},
                pending: false,
                negative: false,
                deficits: false,
              });
              return json(
                res,
                200,
                x.action === 'report'
                  ? empty
                  : {
                      facts: briefFacts(empty),
                      summary: null,
                      by: null,
                      problem: x.ai ? 'NOTHING_TO_SUMMARISE' : undefined,
                    },
              );
            }
            if (x.from === '2021-01-01')
              return json(res, 503, { code: 'LOAD_FAILED' });
            const sales = [
              22400, 31800, 26700, 40200, 36100, 54900, 49200, 38600, 45800,
              32900, 57300, 50800, 63800, 72600,
            ];
            const daily = Array.from({ length: period.days }, (_, i) => {
              const amount = sales[i % sales.length];
              return {
                date: new Date(Date.parse(x.from) + i * 86400000)
                  .toISOString()
                  .slice(0, 10),
                sales: String(amount * 100),
                cost: String(amount * (58 + (i % 8))),
              };
            });
            const locations = ['MUM1', 'MUM2'].map((code, index) => {
              const lines = daily.filter((_, i) => i % 2 === index);
              return {
                code,
                sales: String(lines.reduce((a, l) => a + Number(l.sales), 0)),
                cost: String(lines.reduce((a, l) => a + Number(l.cost), 0)),
              };
            });
            daily.push({
              date: period.previousFrom,
              sales: String(3650000 * period.days),
              cost: String(2390000 * period.days),
            });
            const stock = [24000000, 16000000, 9000000, 6500000, 3500000].map(
              (v, band) => ({
                code: ['WH1', 'MUM1', 'MUM2', 'WH1', 'MUM2'][band],
                band,
                value: String(v),
              }),
            );
            const dashboard = buildDashboard(period, {
              daily,
              locations,
              stock,
              pending: false,
              deficits: false,
              negative: false,
              accounts: {
                INVENTORY: '59000000',
                GOODS_IN_TRANSIT: '5000000',
                WIP_AT_JOBBER: '2000000',
                CUSTOMER_RECEIVABLE: '23000000',
                ACCOUNTS_PAYABLE: '-18000000',
                GRNI: '-4000000',
              },
            });
            if (x.action === 'report') return json(res, 200, dashboard);
            // Use the report ledger even in the simulated Bedrock answer.
            const facts = briefFacts(dashboard, { waiting: 1 }).filter((f) =>
              ['sales', 'waiting'].includes(f.key),
            );
            return json(res, 200, {
              facts,
              summary:
                x.ai && !x.question
                  ? facts
                      .map((f) => (x.language === 'hi' ? f.hi : f.en))
                      .join(' ')
                  : null,
              by: x.ai ? 'bedrock' : null,
              answer: x.question
                ? facts.filter((f) => f.key === 'sales')
                : undefined,
            });
          }

          const mismatch = x.to === '2026-12-30';
          const reports = {
            loyalty: {
              from: x.from,
              to: x.to,
              rows: [
                {
                  unit: unit.id,
                  code: unit.code,
                  opening: { points: 50, value: 5000 },
                  earn: { points: 120, value: 12000 },
                  redeem: { points: -30, value: -3000 },
                  refund: { points: 5, value: 500 },
                  reverse: { points: -10, value: -1000 },
                  expire: { points: -20, value: -2000 },
                  closing: { points: 115, value: 11500 },
                  expiry: {
                    overdue: { points: 10, value: 1000 },
                    soon: { points: 40, value: 4000 },
                    later: { points: 50, value: 5000 },
                    never: { points: 15, value: 1500 },
                  },
                  ledger: mismatch ? 11000 : 11500,
                  difference: mismatch ? 500 : 0,
                },
              ],
            },
            sales: {
              rows: [
                {
                  key: 'DNM220',
                  qty: 14,
                  taxable: 2998800,
                  tax: 539784,
                  cost: 1540000,
                  margin: 1458800,
                  marginBp: 4865,
                },
                {
                  key: 'TEE101',
                  qty: 61,
                  taxable: 4572381,
                  tax: 228619,
                  cost: 1830000,
                  margin: 2742381,
                  marginBp: 5998,
                },
              ],
              total: {
                qty: 75,
                taxable: 7571181,
                tax: 768403,
                cost: 3370000,
                margin: 4201181,
              },
            },
            crossTab: {
              months: ['2026-11', '2026-12'],
              rows: [
                { store: 'MUM1', values: [3100000, 4572381] },
                { store: 'WH1', values: [0, 959520] },
              ],
            },
            stockAge: {
              asOf: '2026-12-17',
              buckets: ['0–30', '31–60', '61–90', '91–180', '180+'],
              rows: [
                {
                  key: 'TEE101',
                  qty: [40, 12, 0, 0, 3],
                  value: [1200000, 360000, 0, 0, 90000],
                },
              ],
            },
            receivables: {
              asOf: '2026-12-17',
              buckets: ['Not due', '1–30', '31–60', '61–90', '90+'],
              rows: [
                {
                  party: 'Bengaluru Traders',
                  buckets: [0, 0, 507526, 0, 0],
                  total: 507526,
                  open: [],
                },
              ],
            },
            payables: {
              asOf: '2026-12-17',
              buckets: ['Not due', '1–30', '31–60', '61–90', '90+'],
              rows: [
                {
                  party: 'Tiruppur Knits',
                  buckets: [125190, 0, 0, 0, 0],
                  total: 125190,
                  open: [],
                },
              ],
            },
            statements: {
              pnl: {
                income: [{ code: '4000', name: 'Sales', amount: 7571181 }],
                expense: [
                  { code: '5000', name: 'Cost of goods sold', amount: 3370000 },
                ],
                profit: 4201181,
              },
              balanceSheet: {
                assets: [
                  { code: '1100', name: 'Cash in hand', amount: 5201181 },
                ],
                liabilities: [],
                equity: [
                  { code: '3000', name: "Owner's capital", amount: 1000000 },
                  { code: '—', name: 'Profit to date', amount: 4201181 },
                ],
                totalAssets: 5201181,
                totalLiabilitiesAndEquity: 5201181,
              },
            },
          };
          return json(res, 200, reports[x.kind]);
        }
        case 'jobs':
          return json(res, 200, {
            jobs: [
              {
                id: '99999999-9999-4999-8999-999999999991',
                docNo: 'JO/00003',
                date: '2026-12-02',
                status: 'open',
                version: 2,
                qty: 20000,
                received: 10000,
                cancelled: 0,
                rate: 15000,
                sku: 'SHIRT-STD-WHITE',
                jobber: 'Stitch Unit',
                site: sites[0].id,
                wip: 331000,
                materials: [
                  {
                    material: items[1].id,
                    sku: 'FABRIC-STD-WHITE',
                    required: 31500,
                    issued: 31500,
                    returned: 0,
                    issuedValue: 630000,
                    returnedValue: 0,
                  },
                  {
                    material: items[2].id,
                    sku: 'BUTTON-STD-WHITE',
                    required: 160000,
                    issued: 160000,
                    returned: 0,
                    issuedValue: 32000,
                    returnedValue: 0,
                  },
                ],
              },
            ],
          });
        case 'boms':
          return json(res, 200, {
            boms: [
              {
                id: randomUUID(),
                item: items[0].id,
                sku: 'SHIRT-STD-WHITE',
                version: 1,
                chargePerPiece: 15000,
                lines: [
                  { material: items[1].id, perPiece: 1500, shrinkBp: 500 },
                  { material: items[2].id, perPiece: 8000, shrinkBp: 0 },
                ],
                materials: [],
              },
            ],
          });
        case 'costSheet': {
          const sheet = costSheet({
            bom: [
              { material: items[1].id, perPiece: 1500, shrinkBp: 500 },
              { material: items[2].id, perPiece: 8000, shrinkBp: 0 },
            ],
            unitCost: { [items[1].id]: 20000, [items[2].id]: 200 },
            chargePerPiece: 15000,
            overheadPerPiece: x.overheadPerPiece ?? 0,
            pricing: x.pricing,
            gstRateFor: (t) => rateFor('6205', t, '2026-12-10'),
            currentRsp: 129900,
            currentRate: 500,
          });
          return json(res, 200, {
            sku: 'SHIRT-STD-WHITE',
            bomVersion: 1,
            ...sheet,
            lines: sheet.lines.map((l, n) => ({
              ...l,
              sku: n ? 'BUTTON-STD' : 'FABRIC-STD',
              source: 'stock',
            })),
          });
        }
        case 'bom':
          return json(res, 200, { id: randomUUID(), version: 2 });
        case 'jobOrder':
          return json(res, 200, {
            id: randomUUID(),
            docNo: 'JO/00004',
            requirement: {},
          });
        case 'jobIssue':
        case 'jobReturn':
          return json(res, 200, { id: randomUUID(), value: 165500 });
        case 'jobReceive':
          return json(res, 200, {
            id: randomUUID(),
            docNo: 'JR/00002',
            material: 331000,
            charges: 150000,
            perPiece: 48100,
          });
        case 'jobCancel':
        case 'jobClose':
          return json(res, 200, {
            id: randomUUID(),
            wastage: 0,
            materialToReturn: {},
          });
        case 'gstr1': {
          const rate = (taxable, igst, cgst = 0) => ({
            rate: 500,
            taxable,
            igst,
            cgst,
            sgst: cgst,
          });
          return json(res, 200, {
            gstin: unit.gstin,
            period: { from: x.month + '-01', to: x.month + '-30' },
            b2b: [
              {
                id: randomUUID(),
                no: 'INV/00031',
                date: x.month + '-05',
                value: 1259400,
                pos: '29',
                gstin: '29AAPFU0939F1ZT',
                name: 'Bengaluru Traders',
                rates: [rate(1199400, 59970)],
              },
            ],
            b2cl: [],
            b2cs: [{ pos: '27', ...rate(4572381, 0, 114310) }],
            cdnr: [
              {
                id: randomUUID(),
                no: 'CN/00001',
                date: x.month + '-08',
                value: 251874,
                pos: '29',
                gstin: '29AAPFU0939F1ZT',
                name: 'Bengaluru Traders',
                rates: [rate(239880, 11994)],
              },
            ],
            cdnur: [],
            hsn: [
              { tab: 'b2b', hsn: '6205', qty: 8, ...rate(959520, 47976) },
              { tab: 'b2c', hsn: '6109', qty: 61, ...rate(4572381, 0, 114310) },
            ],
            docs: [
              {
                kind: 'Credit notes',
                from: 'CN/00001',
                to: 'CN/00001',
                total: 1,
              },
              {
                kind: 'Invoices for outward supply',
                from: 'INV/00031',
                to: 'INV/00031',
                total: 1,
              },
              {
                kind: 'Invoices for outward supply (store bills)',
                from: 'MB/00001',
                to: 'MB/00087',
                total: 87,
              },
            ],
            total: {
              taxable: 5531901,
              igst: 47976,
              cgst: 114310,
              sgst: 114310,
            },
          });
        }
        case 'tds':
          return json(res, 200, {
            period: {
              from: '2026-10-01',
              to: '2026-12-31',
              returnDue: '2027-01-31',
            },
            rows: [
              {
                kind: 'bill',
                date: '2026-12-06',
                vendor: 'TK',
                vendorName: 'Tiruppur Knits',
                docNo: 'PI/00001',
                pan: 'AAPFU0939F',
                section: '194Q',
                amount: 310000,
                tds: 310,
                rateBp: 10,
                notes: [],
              },
              {
                kind: 'bill',
                date: '2026-12-09',
                vendor: 'SL',
                vendorName: 'Sharma Labels',
                docNo: 'PI/00002',
                pan: null,
                section: '194C',
                amount: 50000,
                tds: 500,
                rateBp: 100,
                notes: ['PAN_MISSING'],
              },
            ],
            months: [
              {
                month: '2026-12',
                section: '194C',
                deducted: 500,
                depositDue: '2027-01-07',
              },
              {
                month: '2026-12',
                section: '194Q',
                deducted: 310,
                depositDue: '2027-01-07',
              },
            ],
            sections: [],
            total: 810,
            flagged: 1,
            payableAtEnd: 810,
          });
        case 'gstr3b':
          return json(res, 200, {
            period: {},
            outward: {
              taxable: 5531901,
              igst: 47976,
              cgst: 114310,
              sgst: 114310,
            },
            itc: { taxable: 3100000, igst: 155000, cgst: 0, sgst: 0 },
            used: { 'igst->igst': 47976, 'igst->cgst': 107024 },
            cash: { igst: 0, cgst: 7286, sgst: 114310 },
            carryForward: { igst: 0, cgst: 0, sgst: 0 },
          });
        case 'recon2b': {
          const rows = reconcile2B(
            [
              {
                gstin: '33AAPFU0939F1Z2',
                number: 'TK/2026/0042',
                taxable: 310000,
                tax: 15500,
              },
            ],
            x.portal,
          );
          const count = (status) =>
            rows.filter((r) => r.status === status).length;
          return json(res, 200, {
            period: {},
            rows: rows.map((row) => ({
              ...row,
              ...(row.book
                ? { vendor: 'Tiruppur Knits', docNo: 'PU/00001' }
                : {}),
            })),
            summary: {
              match: count('match'),
              valueMismatch: count('value_mismatch'),
              invoiceMismatch: count('invoice_mismatch'),
              onlyInBooks: count('only_in_books'),
              onlyInPortal: count('only_in_portal'),
              ambiguous: count('ambiguous'),
              creditReview: count('credit_review'),
            },
          });
        }
        case 'customers':
          return json(res, 200, {
            customers: [
              {
                id: '88888888-8888-4888-8888-888888888881',
                code: 'BLR1',
                name: 'Bengaluru Traders',
                gstin: '29AAPFU0939F1ZT',
                stateCode: '29',
                creditLimit: 1000000,
                creditDays: 45,
                priceList: null,
                phone: null,
                active: true,
                version: 1,
                outstanding: 1259400,
              },
              {
                id: '88888888-8888-4888-8888-888888888882',
                code: 'TAILOR',
                name: 'Andheri Alterations',
                gstin: null,
                stateCode: '27',
                creditLimit: null,
                creditDays: 30,
                priceList: null,
                phone: null,
                active: true,
                version: 1,
                outstanding: 59000,
              },
            ],
          });
        case 'priceLists':
          return json(res, 200, {
            priceLists: [
              {
                id: randomUUID(),
                code: 'DIST',
                name: 'Distributors',
                rules: [],
                version: 1,
              },
            ],
          });
        // Stable ids: the screen reloads this list and keeps its selection by id.
        case 'salesDocs': {
          const docs = {
            so: [
              {
                id: '88888888-8888-4888-8888-000000000001',
                docNo: 'SO/00007',
                date: '2026-12-16',
                status: 'held',
                version: 1,
                value: 1259370,
                site: sites[0].id,
                customer: 'Bengaluru Traders',
                customerId: '88888888-8888-4888-8888-888888888881',
                lines: [
                  {
                    id: '88888888-8888-4888-8888-000000000002',
                    item: items[0].id,
                    sku: items[0].sku,
                    qty: 10000,
                    sent: 0,
                    rate: 119940,
                    discountBp: 0,
                    rule: 'shirts',
                  },
                ],
              },
              {
                id: '88888888-8888-4888-8888-000000000003',
                docNo: 'SO/00006',
                date: '2026-12-15',
                status: 'open',
                version: 2,
                value: 629685,
                site: sites[0].id,
                customer: 'Bengaluru Traders',
                customerId: '88888888-8888-4888-8888-888888888881',
                lines: [
                  {
                    id: '88888888-8888-4888-8888-000000000004',
                    item: items[0].id,
                    sku: items[0].sku,
                    qty: 5000,
                    sent: 2000,
                    rate: 119940,
                    discountBp: 0,
                    rule: 'shirts',
                  },
                ],
              },
            ],
            challan: [
              {
                id: '88888888-8888-4888-8888-000000000005',
                docNo: 'DC/00011',
                date: '2026-12-16',
                cost: 120000,
                invoiced: false,
                customer: 'Bengaluru Traders',
                customerId: '88888888-8888-4888-8888-888888888881',
                soNo: 'SO/00006',
              },
            ],
            invoice: [
              {
                id: '88888888-8888-4888-8888-000000000006',
                docNo: 'INV/00031',
                date: '2026-12-05',
                dueDate: '2027-01-19',
                kind: 'goods',
                total: 1259400,
                taxable: 1199400,
                cgst: 0,
                sgst: 0,
                igst: 59970,
                ewbRequired: false,
                customer: 'Bengaluru Traders',
                customerId: '88888888-8888-4888-8888-888888888881',
                lines: [
                  {
                    id: '88888888-8888-4888-8888-000000000007',
                    sku: items[0].sku,
                    qty: 10000,
                    taxable: 1199400,
                    returned: 2000,
                  },
                ],
              },
            ],
            receipt: [
              {
                id: '88888888-8888-4888-8888-000000000008',
                docNo: 'RC/00004',
                date: '2026-12-10',
                amount: 500000,
                mode: 'neft',
                reference: 'UTR9',
                customer: 'Bengaluru Traders',
              },
            ],
            return: [],
          };
          return json(res, 200, { documents: docs[x.kind] ?? [] });
        }
        case 'einvoice': {
          if (!actor.buyerPin)
            return json(res, 200, {
              payload: {},
              problems: [
                { code: 'ADDRESS_MISSING', party: 'buyer' },
                { code: 'PIN_MISSING', party: 'buyer' },
              ],
            });
          return json(res, 200, {
            problems: [],
            payload: {
              Version: '1.1',
              DocDtls: { Typ: 'INV', No: 'INV/00031', Dt: '05/12/2026' },
              BuyerDtls: {
                Gstin: '29AAPFU0939F1ZT',
                Pin: Number(actor.buyerPin),
              },
            },
          });
        }
        case 'customer':
          // Kept per browser so desktop and mobile runs don't share it.
          if (x.pin) actor.buyerPin = x.pin;
          return json(res, 200, { id: x.id ?? randomUUID() });
        case 'priceList':
        case 'soRelease':
        case 'soCancel':
          return json(res, 200, { id: randomUUID() });
        case 'so':
          return json(res, 200, {
            id: randomUUID(),
            docNo: 'SO/00008',
            status: 'open',
            value: 125937,
          });
        case 'challan':
          return json(res, 200, {
            id: randomUUID(),
            docNo: 'DC/00012',
            cost: 60000,
          });
        case 'salesInvoice':
        case 'serviceInvoice':
          return json(res, 200, {
            id: randomUUID(),
            docNo: 'INV/00032',
            total: 377800,
            dueDate: '2027-01-31',
            ewbRequired: false,
          });
        case 'salesReturn':
          return json(res, 200, {
            id: randomUUID(),
            docNo: 'CN/00002',
            total: 125940,
          });
        case 'receipt':
          return json(res, 200, { id: randomUUID(), docNo: 'RC/00005' });
        case 'promotions':
          return json(res, 200, {
            promotions: [
              {
                id: randomUUID(),
                code: 'TEE2',
                name: 'Two tees 20% off',
                basis: 'net',
                buyStyles: ['55555555-5555-4555-8555-555555555551'],
                getStyles: null,
                slabs: [{ min: 179800, percentBp: 2000 }],
                sites: [sites[1].id],
                startsOn: '2026-12-01',
                endsOn: '2026-12-31',
                priority: 10,
                status: 'active',
                version: 2,
                buyCodes: 'TEE101',
                uses: 41,
              },
              {
                id: randomUUID(),
                code: 'FLAT500',
                name: '₹500 off above ₹4,999',
                basis: 'net',
                buyStyles: ['55555555-5555-4555-8555-555555555551'],
                getStyles: null,
                slabs: [{ min: 499900, amount: 50000 }],
                sites: [sites[1].id, sites[2].id],
                startsOn: '2026-12-20',
                endsOn: '2027-01-05',
                priority: 20,
                status: 'test',
                version: 1,
                buyCodes: 'TEE101',
                uses: 0,
              },
            ],
          });
        case 'promotion':
          return json(res, 200, { id: randomUUID() });
        case 'day':
          return json(
            res,
            200,
            actor.erpDay
              ? {
                  day: {
                    id: randomUUID(),
                    date: '2026-12-17',
                    status: 'open',
                    openingFloat: 200000,
                    cashExpected: null,
                    counted: null,
                    deposited: null,
                    floatRetained: null,
                    variance: null,
                    note: null,
                  },
                  totals: {
                    bills: 3,
                    sales: 512300,
                    refunds: 71900,
                    tax: 21700,
                  },
                  modes: [
                    { mode: 'cash', amount: 240400, n: 2 },
                    { mode: 'upi', amount: 200000, n: 1 },
                  ],
                  petty: [
                    {
                      id: randomUUID(),
                      head: 'Tea',
                      amount: 6000,
                      narration: 'Staff tea',
                    },
                  ],
                  expected: 434400,
                  lastFloat: 200000,
                }
              : { day: null, lastFloat: 200000 },
          );
        case 'dayOpen':
          actor.erpDay = true;
          return json(res, 200, { id: randomUUID() });
        case 'pettyCash':
        case 'dayClose':
          return json(res, 200, {
            id: randomUUID(),
            expected: 434400,
            variance: 0,
          });
        case 'bills':
          return json(res, 200, {
            bills: actor.erpBilled
              ? [
                  {
                    id: '77777777-7777-4777-8777-777777777743',
                    no: 'MB/00043',
                    payable: 143800,
                    lines: [{ id: '1' }],
                    tenders: [{ mode: 'cash', amount: 143800 }],
                  },
                ]
              : [],
          });
        case 'shopLinks':
          return json(res, 200, {
            features: [
              'billing',
              'ai_labels',
              'catalogue_stock',
              'website_retail',
              'erp',
            ],
            channels: ['billing'],
            failed: 1,
            skipped: 2,
            linked: 17,
            catalogueOnly: 4,
            erpOnly: 2,
            stockGaps: 1,
            priceGaps: 1,
            differences: [
              {
                sku: 'SHOP-22',
                erpSku: 'ERP-22',
                shopQty: '12',
                erpQty: '10',
                shopPrice: '72550',
                erpPrice: '67500',
              },
            ],
            billMatches: 1,
            references: [
              { bill: 'TK/881', receipt: 'GR/00001', date: '2026-12-03' },
            ],
            sharedGstins: 2,
          });
        case 'setupGuide':
          return json(
            res,
            200,
            setupGuide({
              gstUnits: 1,
              stores: 2,
              billSeries: 1,
              items: 3,
              stockLots: 4,
              labelPrinters: 0,
              bills: 0,
              closedDays: 0,
            }),
          );
        case 'labelCounters':
          return json(res, 200, { counters: ['Main counter'] });
        case 'labelPrint':
          if (Boolean(x.grc) === Boolean(x.lines?.length))
            return json(res, 400, { code: 'LABELS_GRC_OR_ITEMS' });
          return json(res, 200, {
            id: randomUUID(),
            counter: x.counter,
            total: x.grc ? 6 : x.lines.reduce((n, l) => n + l.copies, 0),
            items: x.grc ? 1 : x.lines.length,
          });
        case 'billPrint':
          return json(res, 200, {
            title: 'tax_invoice',
            duplicate: Boolean(x.duplicate),
            offline: false,
            seller: {
              legalName: 'Newvora Fashions Pvt Ltd',
              address: '12 Link Road, Andheri West',
              gstin: '27AAPFU0939F1ZV',
              stateCode: '27',
              store: 'Andheri West',
              city: 'Mumbai',
            },
            no: 'MB/00043',
            date: '2026-12-17',
            time: '10:05',
            refNo: null,
            customer: { phone: 'XXXXXX3210', name: null },
            lines: [
              {
                name: 'Crew Neck Tee M / Black',
                hsn: '6109',
                qty: '2',
                price: 89900,
                discount: 35960,
                taxable: 136990,
                ratePct: 5,
                tax: 6850,
                amount: 143840,
              },
            ],
            taxes: [
              { ratePct: 5, taxable: 136990, cgst: 3425, sgst: 3425, igst: 0 },
            ],
            totals: {
              pieces: '2',
              discount: 35960,
              taxable: 136990,
              cgst: 3425,
              sgst: 3425,
              igst: 0,
              roundOff: -40,
              payable: 143800,
            },
            words: 'Rupees one thousand four hundred and thirty-eight only',
            tenders: [
              { mode: 'loyalty', amount: 12000 },
              { mode: 'cash', amount: 131800 },
            ],
            contact: 'privacy@newvora.in',
          });
        case 'findBill':
          return json(res, 200, {
            bills: [
              {
                id: randomUUID(),
                no: 'MB/00042',
                date: '2026-12-15',
                siteName: 'Andheri West',
                payable: 143800,
                lines: [
                  {
                    id: '77777777-7777-4777-8777-777777777771',
                    item: items[0].id,
                    name: 'Crew Neck Tee M / Black',
                    sku: items[0].sku,
                    qty: 2000,
                    net: 143840,
                    returned: 0,
                    promotion: 'TEE2',
                  },
                ],
                tenders: [{ mode: 'cash', amount: 143800 }],
              },
            ],
          });
        case 'price': {
          const lines = (x.lines ?? []).map((l) => {
            const gross = Math.round((89900 * l.qty) / 1000);
            return { item: l.item, gross, qty: l.qty };
          });
          const pcs = lines.reduce((a, l) => a + l.qty, 0) / 1000;
          const gross = lines.reduce((a, l) => a + l.gross, 0);
          const promo = pcs >= 2 ? Math.round(gross * 0.2) : 0;
          const returned = (x.returns ?? []).reduce(
            (a, r) => a + Math.round((143840 * r.qty) / 2000),
            0,
          );
          const net = gross - promo - returned;
          const payable = Math.round(net / 100) * 100;
          return json(res, 200, {
            gross,
            promoDiscount: promo,
            manualDiscount: 0,
            returned,
            net,
            roundOff: payable - net,
            payable,
            modes: ['cash', 'card', 'upi'],
            maxManualBp: 1000,
            lines: lines.map((l) => ({
              item: l.item,
              name: 'Crew Neck Tee',
              net: promo ? Math.round(l.gross * 0.8) : l.gross,
              rate: 500,
              promoDiscount: promo ? Math.round(l.gross * 0.2) : 0,
              promotionCode: promo ? 'TEE2' : null,
            })),
            returns: [],
            promotions: promo ? [{ code: 'TEE2', discount: promo }] : [],
          });
        }
        // Offline counters: one counter per browser context.
        case 'settlementMatch': {
          const paid = (actor.erpPayouts ?? []).filter((p) => !p.cancelledAt);
          const took = [{ date: '2026-12-18', mode: 'upi', pos: 349700 }];
          const rows = took.map((r) => {
            const lines = paid.flatMap((p) =>
              p.lines.filter((l) => l.date === r.date && l.mode === r.mode),
            );
            const settled = lines.reduce((n, l) => n + l.gross, 0);
            const fee = lines.reduce((n, l) => n + l.fee, 0);
            return {
              ...r,
              settled,
              fee,
              difference: settled - r.pos,
              status: !lines.length
                ? 'not_settled'
                : settled === r.pos
                  ? 'matched'
                  : settled < r.pos
                    ? 'short'
                    : 'over',
            };
          });
          const due = rows.reduce(
            (n, r) =>
              n + (r.status === 'matched' ? 0 : Math.max(-r.difference, 0)),
            0,
          );
          return json(res, 200, {
            from: '2026-11-20',
            to: '2026-12-20',
            today: '2026-12-20',
            lagDays: x.lagDays,
            rows,
            summary: {
              pos: 349700,
              settled: rows.reduce((n, r) => n + r.settled, 0),
              fee: rows.reduce((n, r) => n + r.fee, 0),
              due,
              matched: rows.filter((r) => r.status === 'matched').length,
              waiting: 0,
              notSettled: rows.filter((r) => r.status === 'not_settled').length,
              short: rows.filter((r) => r.status === 'short').length,
              over: rows.filter((r) => r.status === 'over').length,
            },
          });
        }
        case 'settlements':
          return json(res, 200, {
            from: '2026-10-21',
            to: '2026-12-20',
            settlements: (actor.erpPayouts ?? []).toReversed(),
          });
        case 'settlementSave': {
          actor.erpPayouts ??= [];
          if (
            actor.erpPayouts.some(
              (p) => !p.cancelledAt && p.reference === x.reference,
            )
          )
            return json(res, 409, { code: 'SETTLEMENT_ALREADY_SAVED' });
          const gross = x.lines.reduce((n, l) => n + l.gross, 0),
            fee = x.lines.reduce((n, l) => n + l.fee, 0),
            feeGst = x.lines.reduce((n, l) => n + l.feeGst, 0);
          const net = gross - fee - feeGst;
          const mdrBp = gross > 0 ? Math.round((fee * 10000) / gross) : 0;
          actor.erpPayouts.push({
            id: randomUUID(),
            siteName: 'Andheri West',
            provider: x.provider,
            reference: x.reference,
            settledOn: x.settledOn,
            gross,
            fee,
            feeGst,
            net,
            mdrBp,
            accountName: 'Bank',
            cancelledAt: null,
            bankMatched: false,
            lines: x.lines,
          });
          return json(res, 200, {
            id: randomUUID(),
            gross,
            fee,
            feeGst,
            net,
            mdrBp,
            gstLooksOff: Math.abs(feeGst - Math.round(fee * 0.18)) > 100,
          });
        }
        case 'settlementCancel': {
          const p = (actor.erpPayouts ?? []).find((q) => q.id === x.settlement);
          if (!p) return json(res, 404, { code: 'NOT_FOUND' });
          p.cancelledAt = new Date().toISOString();
          return json(res, 200, { ok: true });
        }
        case 'connections':
          return json(res, 200, {
            connections: Object.values(actor.erpConnections ?? {}),
          });
        case 'connectionSave':
        case 'connectionTest': {
          const list = (actor.erpConnections ??= {});
          const provider = x.credentials?.provider ?? x.provider;
          if (x.action === 'connectionTest' && !list[provider])
            return json(res, 404, { code: 'CONNECTION_NOT_FOUND' });
          const good =
            x.action === 'connectionTest' ||
            (x.credentials.keySecret ?? x.credentials.accessToken) !==
              'wrong-secret';
          list[provider] = {
            provider,
            hint:
              x.action !== 'connectionSave'
                ? list[provider].hint
                : provider === 'razorpay'
                  ? x.credentials.keyId.slice(0, 9) +
                    '…' +
                    x.credentials.keyId.slice(-4)
                  : provider === 'whatsapp'
                    ? '+91 96436 25904 · Blythe Diva'
                    : x.credentials.email,
            status: good ? 'ok' : 'failed',
            problem: good ? null : 'KEYS_REFUSED',
            checkedAt: new Date().toISOString(),
          };
          return json(res, 200, {
            id: randomUUID(),
            provider,
            status: list[provider].status,
            problem: list[provider].problem,
          });
        }
        // Website sales: one accepted order waits until it is tried again.
        case 'channelSales': {
          const sales = (actor.erpChannelSales ??= [
            {
              id: randomUUID(),
              channel: 'billing',
              kind: 'return',
              order: randomUUID(),
              reference: 'OR/26-27/Main/0002',
              status: 'skipped',
              problem: 'NO_ORIGINAL_BILL',
              attempts: 1,
              billNo: null,
              payable: null,
            },
            {
              id: randomUUID(),
              channel: 'website',
              kind: 'sale',
              order: randomUUID(),
              reference: 'CM/26-27/Website/0007',
              status: 'failed',
              problem: 'ITEM_NOT_IN_ERP',
              attempts: 1,
              billNo: null,
              payable: null,
            },
          ]);
          const set = actor.erpChannels ?? {};
          return json(res, 200, {
            channels: Object.entries(set).map(([channel, ch]) => {
              const site = sites.find((s) => s.id === ch.site);
              return {
                channel,
                site: ch.site,
                siteCode: site.code,
                siteName: site.name,
                active: ch.active,
                version: ch.version,
              };
            }),
            sales,
            counts: {
              posted: sales.filter((r) => r.status === 'posted').length,
              failed: sales.filter((r) => r.status === 'failed').length,
              skipped: sales.filter((r) => r.status === 'skipped').length,
            },
          });
        }
        // Shared workspace: a teammate, a note for this person and a task.
        case 'workspace': {
          const me = '00000000-0000-4000-8000-0000000000a1';
          const people = [
            { id: me, name: 'You', role: 'owner', backOffice: true },
            {
              id: '00000000-0000-4000-8000-0000000000b2',
              name: 'Asha',
              role: 'member',
              backOffice: false,
            },
          ];
          const posts = (actor.erpPosts ??= [
            {
              id: '00000000-0000-7000-8000-000000000001',
              kind: 'note',
              subject: { type: 'bill', label: 'MB/00001' },
              body: 'Customer asked for a GST copy of this bill.',
              by: people[1].id,
              at: '2026-12-24T09:30:00Z',
              assignee: null,
              due: null,
              status: null,
              doneBy: null,
              version: 1,
              mentions: [me],
              unread: true,
            },
          ]);
          let list = posts;
          if (x.filter === 'open')
            list = posts.filter((p) => p.status === 'open');
          if (x.filter === 'mine')
            list = posts.filter(
              (p) =>
                p.mentions.includes(me) ||
                (p.assignee === me && p.status === 'open'),
            );
          if (x.subject)
            list = list.filter(
              (p) =>
                p.subject?.type === x.subject.type &&
                p.subject.label === x.subject.ref,
            );
          return json(res, 200, {
            posts: list,
            people,
            me,
            canWrite: true,
            unread: posts.filter((p) => p.unread).length,
            next: null,
          });
        }
        case 'gstRates':
          return json(res, 200, { rates: actor.erpGstRates ?? [] });
        case 'gstRate':
          (actor.erpGstRates ??= []).push({
            hsn: x.hsn,
            from: x.from,
            rate: x.rateBp,
            upTo: x.upTo ?? null,
            rateAbove: x.rateAboveBp ?? null,
          });
          return json(res, 200, { id: randomUUID() });
        case 'workspaceUnread':
          // One note for this person waits until the workspace is opened.
          return json(res, 200, {
            unread: actor.erpSeen
              ? 0
              : (actor.erpPosts ?? [{ unread: true }]).filter((p) => p.unread)
                  .length,
          });
        case 'workspaceSeen': {
          const posts = actor.erpPosts ?? [];
          const seen = posts.filter((p) => p.unread).length;
          // The list keeps its New marks until it is loaded again.
          actor.erpSeen = true;
          return json(res, 200, { seen });
        }
        case 'workspacePost': {
          if (x.subject?.ref === 'NOPE')
            return json(res, 404, { code: 'SUBJECT_NOT_FOUND' });
          const posts = (actor.erpPosts ??= []);
          if (actor.erpSeen) for (const p of posts) p.unread = false;
          const id =
            '00000000-0000-7000-8000-' +
            String(posts.length + 1).padStart(12, '0');
          posts.unshift({
            id,
            kind: x.kind,
            subject: x.subject
              ? { type: x.subject.type, label: x.subject.ref }
              : null,
            body: x.body,
            by: '00000000-0000-4000-8000-0000000000a1',
            at: '2026-12-25T08:00:00Z',
            assignee: x.assignee ?? null,
            due: x.due ?? null,
            status: x.kind === 'task' ? 'open' : null,
            doneBy: null,
            version: 1,
            mentions: x.mentions ?? [],
            unread: false,
          });
          return json(res, 200, { id });
        }
        case 'workspaceTask': {
          const p = (actor.erpPosts ?? []).find((r) => r.id === x.post);
          if (!p) return json(res, 404, { code: 'TASK_NOT_FOUND' });
          if (p.version !== x.version)
            return json(res, 409, { code: 'VERSION_CONFLICT' });
          p.status = x.done ? 'done' : 'open';
          p.doneBy = x.done ? '00000000-0000-4000-8000-0000000000a1' : null;
          p.version++;
          return json(res, 200, { id: p.id, version: p.version });
        }
        case 'channel': {
          const site = sites.find((s) => s.id === x.site);
          if (!site) return json(res, 404, { code: 'SITE_NOT_FOUND' });
          if (site.kind === 'unmanaged')
            return json(res, 422, { code: 'NOT_A_STOCK_SITE' });
          const set = (actor.erpChannels ??= {});
          if ((set[x.channel]?.version ?? 0) !== x.version)
            return json(res, 409, { code: 'VERSION_CONFLICT' });
          set[x.channel] = {
            site: x.site,
            active: x.active,
            version: x.version + 1,
          };
          return json(res, 200, { id: randomUUID(), version: x.version + 1 });
        }
        case 'channelRetry': {
          const row = (actor.erpChannelSales ?? []).find((r) => r.id === x.id);
          if (!row) return json(res, 404, { code: 'NOT_FOUND' });
          if (!actor.erpChannels?.[row.channel])
            return json(res, 200, {
              id: x.id,
              status: 'failed',
              bill: null,
              problem: 'CHANNEL_OFF',
            });
          Object.assign(row, {
            status: 'posted',
            problem: null,
            attempts: row.attempts + 1,
            billNo: 'WB/0001',
            payable: '189900',
          });
          return json(res, 200, { id: x.id, status: 'posted', bill: x.id });
        }
        case 'shipments':
          return json(res, 200, {
            shipments: (actor.erpShipments ?? []).filter(
              (r) => r.challan === x.challan,
            ),
          });
        case 'shipmentBook': {
          if (actor.erpConnections?.shiprocket?.status !== 'ok')
            return json(res, 409, { code: 'SHIPROCKET_NOT_CONNECTED' });
          const list = (actor.erpShipments ??= []);
          const row = {
            id: randomUUID(),
            challan: x.challan,
            awb: 'AWB77001',
            courier: 'Delhivery',
            status: 'booked',
            tracking: null,
            cod: x.cod,
          };
          list.unshift(row);
          return json(res, 200, {
            id: row.id,
            awb: row.awb,
            courier: row.courier,
            problem: null,
          });
        }
        case 'shipmentTrack': {
          const row = (actor.erpShipments ?? []).find((r) => r.id === x.id);
          if (!row) return json(res, 404, { code: 'SHIPMENT_NOT_FOUND' });
          row.status = 'in_transit';
          row.tracking = 'IN TRANSIT';
          return json(res, 200, {
            id: row.id,
            status: row.status,
            tracking: row.tracking,
          });
        }
        case 'whatsappSend':
          if (actor.erpConnections?.whatsapp?.status !== 'ok')
            return json(res, 409, { code: 'WHATSAPP_NOT_CONNECTED' });
          return json(res, 200, {
            id: randomUUID(),
            status: 'sent',
            problem: null,
            to: '…3210',
          });
        case 'whatsappSent':
          return json(res, 200, { messages: [] });
        // Payment links: the first check finds it unpaid, the next one paid.
        case 'paymentLinks':
          return json(res, 200, {
            links: (actor.erpLinks ?? []).filter(
              (l) => l.invoice === x.invoice,
            ),
          });
        case 'paymentLink': {
          if (actor.erpConnections?.razorpay?.status !== 'ok')
            return json(res, 409, { code: 'RAZORPAY_NOT_CONNECTED' });
          const list = (actor.erpLinks ??= []);
          if (
            list.some((l) => l.invoice === x.invoice && l.status === 'created')
          )
            return json(res, 409, { code: 'LINK_ALREADY_OPEN' });
          const link = {
            id: randomUUID(),
            invoice: x.invoice,
            url: 'https://rzp.io/rzp/AbCd1234',
            amount: x.amount ?? 1259370,
            status: 'created',
            receiptNo: null,
            createdAt: new Date().toISOString(),
            checks: 0,
          };
          list.push(link);
          return json(res, 200, {
            id: link.id,
            url: link.url,
            amount: link.amount,
            status: 'created',
          });
        }
        case 'paymentLinkCheck': {
          const link = (actor.erpLinks ?? []).find((l) => l.id === x.id);
          if (!link) return json(res, 404, { code: 'LINK_NOT_FOUND' });
          if (link.status === 'created' && ++link.checks > 1) {
            link.status = 'paid';
            link.receiptNo = 'RC/00006';
          }
          return json(res, 200, {
            id: link.id,
            status: link.status,
            receiptNo: link.receiptNo,
          });
        }
        case 'paymentLinkCancel': {
          const link = (actor.erpLinks ?? []).find((l) => l.id === x.id);
          if (!link) return json(res, 404, { code: 'LINK_NOT_FOUND' });
          link.status = 'cancelled';
          return json(res, 200, { id: link.id, status: 'cancelled' });
        }
        case 'connectionRemove':
          delete actor.erpConnections?.[x.provider];
          return json(res, 200, { id: randomUUID() });
        case 'privacy': {
          const open = (actor.erpRequests ?? []).filter(
            (r) => r.status === 'open',
          );
          return json(res, 200, {
            notice:
              actor.erpPrivacy?.notice ??
              'We use your mobile number to send your bill, keep your points and, only if you agree, send offers. Ask the store to see, correct or erase it.',
            contact: actor.erpPrivacy?.contact ?? '',
            retentionMonths: actor.erpPrivacy?.retentionMonths ?? null,
            updatedAt: null,
            set: Boolean(actor.erpPrivacy),
            open: open.length,
            overdue: 0,
            dueSoon: 0,
          });
        }
        case 'privacySave':
          actor.erpPrivacy = {
            notice: x.notice,
            contact: x.contact,
            retentionMonths: x.retentionMonths,
          };
          return json(res, 200, { ok: true, ...actor.erpPrivacy });
        case 'salespeople': {
          const list = (actor.erpSalespeople ??= structuredClone(SALESPEOPLE));
          return json(res, 200, {
            salespeople: list.filter((p) => x.all || p.active),
          });
        }
        case 'salesperson': {
          const list = (actor.erpSalespeople ??= structuredClone(SALESPEOPLE));
          if (x.id) {
            const p = list.find((q) => q.id === x.id);
            if (!p) return json(res, 404, { code: 'NOT_FOUND' });
            if (p.code !== x.code)
              return json(res, 422, { code: 'SALESPERSON_CODE_FIXED' });
            Object.assign(p, { name: x.name, active: x.active });
            return json(res, 200, { id: p.id });
          }
          if (list.some((q) => q.code === x.code))
            return json(res, 409, { code: 'DUPLICATE' });
          const p = {
            id: randomUUID(),
            code: x.code,
            name: x.name,
            active: true,
          };
          list.push(p);
          return json(res, 200, { id: p.id });
        }
        case 'salespersonSales':
          if (x.to < x.from) return json(res, 422, { code: 'DATE_RANGE' });
          return json(res, 200, {
            from: x.from,
            to: x.to,
            rows: [
              {
                id: SALESPEOPLE[0].id,
                code: 'RK',
                name: 'Ravi Kumar',
                bills: 3,
                pieces: 5000,
                returned: 1000,
                taxable: 249000,
                net: 278880,
              },
              {
                id: null,
                code: null,
                name: null,
                bills: 1,
                pieces: 1000,
                returned: 0,
                taxable: 49500,
                net: 55440,
              },
            ],
          });
        case 'bins': {
          const list = (actor.erpBins ??= []);
          const held = (actor.erpBinStock ??= {});
          return json(res, 200, {
            bins: list
              .filter((b) => x.all || b.active)
              .map((b) => ({
                ...b,
                pieces: String(
                  Object.values(held[b.id] ?? {}).reduce((a, q) => a + q, 0),
                ),
              })),
          });
        }
        case 'bin': {
          const list = (actor.erpBins ??= []);
          const held = (actor.erpBinStock ??= {});
          if (x.id) {
            const b = list.find((q) => q.id === x.id);
            if (!b) return json(res, 404, { code: 'BIN_NOT_FOUND' });
            if (b.code !== x.code)
              return json(res, 422, { code: 'BIN_CODE_FIXED' });
            const pieces = Object.values(held[b.id] ?? {}).reduce(
              (a, q) => a + q,
              0,
            );
            if (x.active === false && pieces > 0)
              return json(res, 422, { code: 'BIN_NOT_EMPTY' });
            Object.assign(b, {
              zone: x.zone ?? null,
              active: x.active ?? true,
            });
            return json(res, 200, { id: b.id });
          }
          if (list.some((q) => q.code === x.code))
            return json(res, 409, { code: 'DUPLICATE' });
          const b = {
            id: randomUUID(),
            code: x.code,
            zone: x.zone ?? null,
            active: true,
          };
          list.push(b);
          return json(res, 200, { id: b.id });
        }
        case 'binMove': {
          const held = (actor.erpBinStock ??= {});
          const binned = (item) =>
            Object.values(held).reduce((a, m) => a + (m[item] ?? 0), 0);
          if (x.from) {
            const have = held[x.from]?.[x.item] ?? 0;
            if (have < x.qty) return json(res, 422, { code: 'BIN_SHORT' });
            held[x.from][x.item] = have - x.qty;
          } else if (BIN_ON_HAND - binned(x.item) < x.qty)
            return json(res, 422, { code: 'NOT_ENOUGH_UNBINNED' });
          if (x.to) {
            held[x.to] ??= {};
            held[x.to][x.item] = (held[x.to][x.item] ?? 0) + x.qty;
          }
          return json(res, 200, {
            id: randomUUID(),
            onHand: String(BIN_ON_HAND),
            binned: String(binned(x.item)),
          });
        }
        case 'binStock': {
          const list = actor.erpBins ?? [];
          const held = actor.erpBinStock ?? {};
          return json(res, 200, {
            stock: items.slice(0, 2).map((i) => {
              const bins = list
                .map((b) => ({ code: b.code, qty: held[b.id]?.[i.id] ?? 0 }))
                .filter((b) => b.qty > 0);
              const total = bins.reduce((a, b) => a + b.qty, 0);
              return {
                item: i.id,
                sku: i.sku,
                style: i.style,
                onHand: String(BIN_ON_HAND),
                binned: String(total),
                unbinned: String(Math.max(0, BIN_ON_HAND - total)),
                over: null,
                bins: bins.map((b) => ({ code: b.code, qty: String(b.qty) })),
              };
            }),
          });
        }
        case 'binFind':
          return json(res, 200, { bins: [], onHand: String(BIN_ON_HAND) });
        case 'breaches': {
          const now = new Date().toISOString();
          return json(res, 200, {
            now,
            breaches: (actor.erpBreaches ?? [])
              .filter((b) => x.all || !b.closedAt)
              .map((b) => ({ ...b, ...breachState(b, now) })),
          });
        }
        case 'breach': {
          const now = new Date().toISOString();
          let b;
          try {
            b = checkBreach(x, now);
          } catch (e) {
            return json(res, 400, { code: e.code });
          }
          const row = {
            id: randomUUID(),
            version: 1,
            ...b,
            boardToldAt: null,
            shoppersToldAt: null,
            shoppersTold: null,
            cause: null,
            remedial: null,
            boardReportAt: null,
            closedAt: null,
            outcome: null,
          };
          (actor.erpBreaches ??= []).push(row);
          return json(res, 200, { id: row.id, ...breachState(row, now) });
        }
        case 'breachUpdate': {
          const now = new Date().toISOString();
          const b = (actor.erpBreaches ?? []).find((q) => q.id === x.breach);
          if (!b) return json(res, 404, { code: 'BREACH_NOT_FOUND' });
          if (b.closedAt) return json(res, 409, { code: 'BREACH_CLOSED' });
          if (b.version !== x.version)
            return json(res, 409, { code: 'VERSION_CONFLICT' });
          for (const k of ['affected', 'impact', 'mitigation', 'shopperSteps'])
            if (x[k] !== undefined) b[k] = x[k];
          for (const k of ['boardToldAt', 'shoppersToldAt', 'boardReportAt'])
            if (x[k] !== undefined) b[k] = checkStepTime(x[k], b.awareAt, now);
          if (x.shoppersTold !== undefined) b.shoppersTold = x.shoppersTold;
          if (x.cause !== undefined) b.cause = x.cause;
          if (x.remedial !== undefined) b.remedial = x.remedial;
          if (x.outcome !== undefined) {
            b.closedAt = now;
            b.outcome = x.outcome;
          }
          b.version++;
          return json(res, 200, { ...b, ...breachState(b, now) });
        }
        case 'shopperRequest': {
          actor.erpRequests ??= [];
          const due = new Date(Date.parse(x.receivedOn) + 90 * 86400000)
            .toISOString()
            .slice(0, 10);
          const r = {
            id: randomUUID(),
            phone: x.phone,
            kind: x.kind,
            receivedOn: x.receivedOn,
            note: x.note ?? null,
            status: 'open',
            closedAt: null,
            outcome: null,
            due,
            daysLeft: 90,
            state: 'open',
          };
          actor.erpRequests.push(r);
          return json(res, 200, { id: r.id, due, daysLeft: 90, state: 'open' });
        }
        case 'shopperRequests':
          return json(res, 200, {
            today: '2026-12-20',
            requests: (actor.erpRequests ?? []).filter(
              (r) => x.all || r.status === 'open',
            ),
          });
        case 'shopperRequestClose': {
          const r = (actor.erpRequests ?? []).find((q) => q.id === x.request);
          if (!r) return json(res, 404, { code: 'REQUEST_NOT_FOUND' });
          if (r.status !== 'open')
            return json(res, 409, { code: 'REQUEST_CLOSED' });
          Object.assign(r, {
            status: x.status,
            state: x.status,
            outcome: x.outcome,
            closedAt: new Date().toISOString(),
          });
          return json(res, 200, { id: r.id, status: x.status });
        }
        case 'shopperExport':
          return json(res, 200, {
            phone: x.phone,
            names: ['Meera'],
            exportedOn: '2026-12-20',
            purposes: actor.erpPrivacy?.notice ?? '',
            contact: actor.erpPrivacy?.contact ?? null,
            bills: [],
            consent: [],
            points: [],
            requests: (actor.erpRequests ?? []).filter(
              (r) => r.phone === x.phone,
            ),
          });
        case 'shopperRetention':
          if (!actor.erpPrivacy?.retentionMonths)
            return json(res, 409, { code: 'RETENTION_OFF' });
          if (x.dryRun)
            return json(res, 200, {
              dryRun: true,
              months: actor.erpPrivacy.retentionMonths,
              cutoff: '2024-12-20',
              due: actor.erpRetained ? 0 : 2,
              held: 0,
              sample: actor.erpRetained
                ? []
                : [
                    { phone: '9000000071', lastSeen: '2023-01-05' },
                    { phone: '9000000072', lastSeen: '2024-02-11' },
                  ],
            });
          actor.erpRetained = true;
          return json(res, 200, {
            dryRun: false,
            months: actor.erpPrivacy.retentionMonths,
            cutoff: '2024-12-20',
            erased: 2,
            bills: 5,
            left: 0,
            held: 0,
          });
        case 'counters':
          return json(res, 200, {
            counters: actor.erpCounter
              ? [{ ...actor.erpCounter, bills: 0, lastSeq: 0, gaps: [] }]
              : [],
          });
        case 'counterSave':
          actor.erpCounter = {
            id: '88888888-8888-4888-8888-888888888881',
            code: x.code,
            prefix: 'MUM1' + x.code,
            device: null,
          };
          return json(res, 200, actor.erpCounter);
        case 'counterClaim':
          actor.erpCounter = { ...actor.erpCounter, device: x.device };
          return json(res, 200, {
            id: actor.erpCounter.id,
            site: '22222222-2222-4222-8222-222222222222',
            code: actor.erpCounter.code,
            prefix: actor.erpCounter.prefix,
            used: [],
          });
        case 'counterSnapshot':
          return json(res, 200, {
            site: x.site,
            at: '2026-12-17T04:30:00.000Z',
            today: '2026-12-17',
            store: {
              name: 'Andheri West',
              code: 'MUM1',
              unit: 'Newvora Fashions Pvt Ltd',
              gstin: '27AAPFU0939F1ZV',
              address: '12 Link Road, Andheri West',
              stateCode: '27',
              city: 'Mumbai',
            },
            policy: {
              maxManualDiscountBp: 1000,
              roundTo: 'rupee',
              paymentModes: ['cash', 'card', 'upi'],
            },
            truncated: false,
            items: items.map((i) => ({
              id: i.id,
              sku: i.sku,
              barcode: i.barcode,
              style: i.style,
              article: '55555555-5555-4555-8555-555555555551',
              name: `${i.style} ${i.size} / ${i.colour}`,
              hsn: i.hsn,
              mrp: i.mrp,
              rsp: i.rsp,
            })),
            promotions: [],
            salespeople: actor.erpSalespeople ?? SALESPEOPLE,
          });
        case 'bill':
          if (
            (x.lines ?? []).some(
              (l) =>
                l.salesperson &&
                !(actor.erpSalespeople ?? SALESPEOPLE).some(
                  (p) => p.id === l.salesperson,
                ),
            )
          )
            return json(res, 404, { code: 'SALESPERSON_NOT_FOUND' });
          if (x.offline) {
            (actor.erpOfflineBills ??= []).push(x.clientRef);
            return json(res, 200, {
              id: randomUUID(),
              no: 'MUM1C1/26/' + String(x.offline.seq).padStart(6, '0'),
              payable: x.offline.printedPayable,
              flags: [],
            });
          }
          actor.erpBilled = true;
          return json(res, 200, {
            id: randomUUID(),
            no: 'MB/00043',
            payable: 143800,
            roundOff: -40,
            change: settleTenders(143800, x.tenders, x.cashGiven).change,
            net: 143840,
            taxable: 136990,
            cgst: 3425,
            sgst: 3425,
            igst: 0,
            promoDiscount: 35960,
            manualDiscount: 0,
            deficits: 0,
            points: x.customerPhone
              ? (() => {
                  const used = (x.tenders ?? [])
                    .filter((t) => t.mode === 'loyalty')
                    .reduce((a, t) => a + t.amount, 0);
                  const earned = Math.floor(((143800 - used) * 5) / 10000);
                  return {
                    earned,
                    redeemed: used / 100,
                    refunded: 0,
                    reversed: 0,
                    notRecovered: 0,
                    balance: 120 - used / 100 + earned,
                    balanceValue: (120 - used / 100 + earned) * 100,
                  };
                })()
              : null,
          });
        case 'alternates':
          return json(res, 200, {
            items: items.map((i) => ({ id: i.id, sku: i.sku })),
          });
        case 'lookup':
          return json(res, 200, { items });
        case 'vendorPrices':
          return json(res, 200, {
            prices: (actor.erpPrices ?? []).concat([
              {
                id: '77777777-7777-4777-8777-777777777771',
                from: '2026-11-01',
                rate: 30000,
                code: 'TEE101',
                name: 'Crew Neck Tee',
                basis: 'style',
              },
            ]),
          });
        case 'vendorPrice':
          actor.erpPrices = [
            {
              id: randomUUID(),
              from: x.from,
              rate: x.rate,
              code: 'TEE101-M-BLACK',
              name: 'Crew Neck Tee',
              basis: 'item' in x.target ? 'item' : 'style',
            },
          ];
          return json(res, 200, { id: randomUUID() });
        case 'purchaseRates':
          return json(res, 200, {
            rates: x.items.map((item) => ({
              item,
              list: {
                id: randomUUID(),
                rate: 30000,
                from: '2026-11-01',
                basis: 'style',
              },
            })),
          });
        case 'documents':
          if (x.kind === 'po')
            return json(res, 200, {
              documents: [
                {
                  id: randomUUID(),
                  docNo: 'MUM/2627/00011',
                  date: '2026-12-15',
                  status: 'approved',
                  version: 2,
                  vendor: 'Tiruppur Knits',
                  vendorId: vendors[0].id,
                  site: sites[0].id,
                  lines: items.slice(0, 2).map((i, n) => ({
                    id: randomUUID(),
                    item: i.id,
                    sku: i.sku,
                    qty: 120000,
                    received: n ? 0 : 60000,
                    uom: 'PCS',
                    rate: 31000,
                    listRate: 30000,
                  })),
                },
                {
                  id: randomUUID(),
                  docNo: 'MUM/2627/00010',
                  date: '2026-12-12',
                  status: 'draft',
                  version: 1,
                  vendor: 'Surat Denim House',
                  vendorId: vendors[1].id,
                  site: sites[0].id,
                  lines: [],
                },
              ],
            });
          if (x.kind === 'grc')
            return json(res, 200, {
              documents: [
                {
                  id: randomUUID(),
                  docNo: 'MUM/2627/00030',
                  date: '2026-12-16',
                  value: '1860000',
                  vendor: 'Tiruppur Knits',
                  site: sites[0].id,
                  vendorRef: 'TK/881',
                },
              ],
            });
          return json(res, 200, {
            documents: [
              {
                id: randomUUID(),
                docNo: 'MUM/2627/00006',
                date: '2026-12-16',
                status: 'in_transit',
                version: 1,
                value: '930000',
                from: sites[0].id,
                to: sites[1].id,
                receivedNo: null,
                lines: [
                  {
                    id: randomUUID(),
                    sku: 'TEE101-M-BLACK',
                    sent: 30000,
                    received: null,
                    shortage: null,
                  },
                ],
              },
              {
                id: randomUUID(),
                docNo: 'MUM/2627/00005',
                date: '2026-12-10',
                status: 'received',
                version: 2,
                value: '620000',
                from: sites[0].id,
                to: sites[2].id,
                receivedNo: 'MUM/2627/00004',
                lines: [],
              },
            ],
          });
        case 'stock':
          return json(res, 200, {
            stock: items.flatMap((i, n) =>
              sites.slice(0, 2).map((s, k) => ({
                site: s.id,
                item: i.id,
                sku: i.sku,
                style: i.style,
                qty: String((30 - n * 7 - k * 9) * 1000),
                value: String((30 - n * 7 - k * 9) * 31000),
              })),
            ),
          });
        case 'moves':
          return json(res, 200, {
            more: false,
            moves: [
              {
                date: '2026-12-16',
                site: sites[0].id,
                docType: 'transfer_out',
                reference: 'TR/00001',
                qty: '-30000',
                balance: '30000',
                value: '-930000',
              },
              {
                date: '2026-12-16',
                site: sites[0].id,
                docType: 'grc',
                reference: 'GR/00001',
                qty: '60000',
                balance: '60000',
                value: '1860000',
              },
            ].filter(
              (m) =>
                (!x.from || m.date >= x.from) &&
                (!x.to || m.date <= x.to) &&
                (m.reference + ' ' + m.docType.replaceAll('_', ' '))
                  .toLowerCase()
                  .includes((x.q ?? '').toLowerCase()),
            ),
          });
        // WhatsApp chats: one customer who wrote an hour ago.
        case 'chats': {
          actor.erpChats ??= [
            {
              id: '01938e2a-0000-7000-8000-0000000c4a75',
              waId: '919876543210',
              name: 'Asha',
              lastAt: new Date(Date.now() - 3600000).toISOString(),
              unread: 1,
              openUntil: new Date(Date.now() + 23 * 3600000).toISOString(),
              preview: 'Is the red kurta there in M?',
              messages: [
                {
                  id: 'm1',
                  direction: 'in',
                  kind: 'text',
                  body: 'Is the red kurta there in M?',
                  status: 'received',
                  sentAt: new Date(Date.now() - 3600000).toISOString(),
                },
              ],
            },
          ];
          return json(res, 200, {
            chats: actor.erpChats.map(({ messages, ...c }) => c),
          });
        }
        case 'chatMessages':
        case 'chatSeen':
        case 'chatReply': {
          const chat = (actor.erpChats ?? []).find((c) => c.id === x.chat);
          if (!chat) return json(res, 404, { code: 'CHAT_NOT_FOUND' });
          if (x.action === 'chatMessages')
            return json(res, 200, { messages: chat.messages });
          if (x.action === 'chatSeen') {
            chat.unread = 0;
            return json(res, 200, { id: chat.id });
          }
          if (actor.erpConnections?.whatsapp?.status !== 'ok')
            return json(res, 409, { code: 'WHATSAPP_NOT_CONNECTED' });
          chat.messages.push({
            id: 'm' + (chat.messages.length + 1),
            direction: 'out',
            kind: 'text',
            body: x.text,
            status: 'sent',
            sentAt: new Date().toISOString(),
          });
          chat.preview = x.text;
          return json(res, 200, { id: 'sent', status: 'sent' });
        }
        default:
          return json(res, 200, {
            id: randomUUID(),
            items: 12,
            docNo: 'MUM/2627/00032',
            value: 0,
          });
      }
    }
    if (path === '/v1/me/console') {
      if (!actor.staff) return json(res, 403, { code: 'FORBIDDEN' });
      const names = [
        'Lotus Studio',
        'Moonstone & Co.',
        'Kesar Jewels',
        'Iris Atelier',
        'Gulmohar',
        'Tara Silver',
      ];
      const prices = [
        'labels',
        'labels_billing',
        'combo',
        'website',
        'build',
      ].map((code, i) => ({
        code,
        net: [200000, 500000, 800000, 200000, 1500000][i],
        amount: [236000, 590000, 944000, 236000, 1770000][i],
        version: 1,
      }));
      const shops = names.map((name, i) => ({
        id: randomUUID(),
        name,
        status: ['active', 'trial', 'active', 'grace', 'trial', 'locked'][i],
        days: 3,
        version: 1,
        owner: false,
        trialEnd: '2026-12-15T00:00:00Z',
        mrr: [944000, 0, 590000, 0, 0, 0][i],
        features: ['ai_labels', 'billing'],
        grants: [],
        last: '2026-12-11T04:30:00Z',
        suspended: i === 5,
        kind: [
          'retailer',
          'wholesaler',
          'manufacturer',
          'retailer',
          'other',
          'retailer',
        ][i],
        city: 'New Delhi',
        phone: '98765432' + String(10 + i),
        created: '2026-12-01T05:30:00Z',
        usage: ['bills', 'stickers', 'ai'].map((metric, j) => ({
          metric,
          units: [124, 1450, 20][j] + i * 3,
          cost: null,
          provider: null,
        })),
      }));
      if (req.method === 'POST') {
        const input = JSON.parse(await body(req));
        if (!req.headers['idempotency-key'])
          return json(res, 400, { code: 'MISSING_KEY' });
        if (input.action === 'view')
          return json(res, 200, { ok: true, view: shops[0] });
      }
      const payments = shops
        .filter((s) => s.mrr)
        .map((s, i) => ({
          id: randomUUID(),
          shop: s.id,
          code: i ? 'labels_billing' : 'combo',
          amount: s.mrr,
          status: 'charged',
          method: 'razorpay',
          version: 1,
          invoice: null,
          date: s.last,
          events: ['subscription.charged'],
        }));
      const accounts = [
        ...shops.map((s, i) => ({
          id: randomUUID(),
          email: 'owner' + i + '@example.invalid',
          name: i % 2 ? null : 'Owner ' + (i + 1),
          joined: '2026-12-01T05:30:00Z',
          lastSignIn: '2026-12-16T05:30:00Z',
          signIns: 3 + i,
          shop: s.id,
        })),
        {
          id: randomUUID(),
          email: 'lead@example.invalid',
          name: null,
          joined: '2026-12-16T05:30:00Z',
          lastSignIn: '2026-12-16T05:30:00Z',
          signIns: 1,
          shop: null,
        },
      ];
      return json(res, 200, { accounts, shops, prices, payments, leads: [] });
    }
    if (path === '/v1/me/bootstrap' && req.method === 'POST') {
      actor.profile ??= {
        id: randomUUID(),
        email: 'founder@example.invalid',
        fullName: 'Test Founder',
        locale: 'en-IN',
        timezone: 'Asia/Kolkata',
        theme: 'light',
        memberships: [],
        securityEvents: [],
      };
      actor.shops ??= [];
      const data = JSON.parse(await body(req));
      event(actor.profile, data.stepUp ? 'step_up' : 'sign_in');
      return json(res, 200, actor.profile);
    }
    if (!actor.profile)
      return json(res, 404, { status: 404, code: 'ACCOUNT_NOT_FOUND' });
    // One account = one shop, mirroring the API.
    const ownShop = () =>
      actor.profile.memberships.find((m) => m.role === 'owner');
    if (path === '/v1/me/shop' && req.method === 'GET')
      return json(res, 200, { id: ownShop()?.id ?? null });
    if (path === '/v1/me/shop' && req.method === 'POST') {
      const input = JSON.parse(await body(req));
      if (
        !/^[6-9][0-9]{9}$/.test(String(input?.phone ?? '')) ||
        String(input?.name ?? '').trim().length < 2
      )
        return json(res, 400, { status: 400, code: 'INVALID_REQUEST' });
      const existing = ownShop();
      if (existing) return json(res, 200, { id: existing.id, created: false });
      const org = {
        id: randomUUID(),
        slug: 'shop-' + randomBytes(3).toString('hex'),
        name: input.name.trim(),
        role: 'owner',
        plan: 'free',
      };
      actor.profile.memberships.push(org);
      actor.shops ??= [];
      actor.shops.push({
        id: org.id,
        name: org.name,
        status: 'trial',
        features: [
          'ai_labels',
          'billing',
          'catalogue_stock',
          'website_retail',
          'erp',
        ],
        trialEnd: new Date(Date.now() + 14 * 86400000).toISOString(),
        days: 14,
        version: 1,
        owner: true,
        suspended: false,
      });
      return json(res, 200, { id: org.id, created: true });
    }
    if (path === '/v1/me/organizations' && req.method === 'POST') {
      if (ownShop())
        return json(res, 409, { status: 409, code: 'SHOP_ALREADY_OWNED' });
      const input = JSON.parse(await body(req));
      const name = String(input?.name ?? '').trim();
      if (!name || name.length > 80)
        return json(res, 400, { status: 400, code: 'INVALID_REQUEST' });
      const rawSlug =
        typeof input?.slug === 'string' && input.slug.trim()
          ? input.slug.trim().toLowerCase()
          : name
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-+|-+$/g, '')
              .slice(0, 32)
              .replace(/-+$/g, '') || 'org-' + randomBytes(3).toString('hex');
      if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(rawSlug))
        return json(res, 400, { status: 400, code: 'INVALID_REQUEST' });
      const taken = Array.from(accounts.values()).some((entry) =>
        entry.profile?.memberships?.some((m) => m.slug === rawSlug),
      );
      if (taken)
        return json(res, 409, { status: 409, code: 'ORG_SLUG_CONFLICT' });
      const org = {
        id: randomUUID(),
        slug: rawSlug,
        name,
        role: 'owner',
        plan: 'free',
      };
      actor.profile.memberships.push(org);
      actor.profile.memberships.sort((a, b) => a.slug.localeCompare(b.slug));
      actor.shops ??= [];
      actor.shops.push({
        id: org.id,
        name: org.name,
        status: 'trial',
        features: ['ai_labels', 'billing', 'catalogue_stock'],
        trialEnd: new Date(Date.now() + 14 * 86400000).toISOString(),
        days: 14,
        version: 1,
        owner: true,
      });
      return json(res, 201, { organization: org, account: actor.profile });
    }
    if (path === '/v1/me/invites' && req.method === 'POST') {
      const x = JSON.parse((await body(req)) || '{}');
      if (x.action === 'list') return json(res, 200, { invites: [] });
      return json(res, 404, { code: 'INVITE_NOT_FOUND' });
    }
    if (path.startsWith('/v1/me/team/') && req.method === 'POST') {
      const x = JSON.parse((await body(req)) || '{}');
      const team = (actor.team ??= {
        members: [
          {
            id: actor.profile.id ?? '00000000-0000-7000-8000-000000000001',
            name: actor.profile.fullName ?? null,
            email: actor.profile.email,
            role: 'owner',
          },
        ],
        invites: [],
      });
      if (x.action === 'invite') {
        team.invites.push({
          id: randomUUID(),
          email: x.email,
          role: x.role,
          expires: new Date(Date.now() + 7 * 86400000).toISOString(),
        });
        return json(res, 200, { id: randomUUID() });
      }
      if (x.action === 'revoke') {
        team.invites = team.invites.filter((i) => i.id !== x.id);
        return json(res, 200, { id: x.id });
      }
      return json(res, 200, team);
    }
    if (path === '/v1/me/access' && req.method === 'GET') {
      const shops = actor.shops ?? [];
      const prices = shops.length
        ? ['labels', 'labels_billing', 'combo', 'website', 'build'].map(
            (code, i) => ({
              code,
              net: [200000, 500000, 800000, 200000, 1500000][i],
              amount: [236000, 590000, 944000, 236000, 1770000][i],
              version: 1,
            }),
          )
        : [];
      return json(res, 200, { shops, prices });
    }
    if (path === '/v1/me/passkeys' && req.method === 'GET')
      return json(res, 200, { passkeys: [] });
    if (path === '/v1/me/sign-out' || path === '/v1/me/global-sign-out') {
      event(
        actor.profile,
        path.endsWith('/global-sign-out') ? 'global_sign_out' : 'sign_out',
      );
      return json(res, 204, null);
    }
    if (path === '/v1/me' && req.method === 'PATCH') {
      const patch = JSON.parse(await body(req));
      for (const key of ['fullName', 'locale', 'timezone', 'theme'])
        if (key in patch) actor.profile[key] = patch[key];
    }
    if (path === '/v1/me' && ['GET', 'PATCH'].includes(req.method))
      return json(res, 200, actor.profile);
    if (path === '/v1/me' && req.method === 'DELETE') {
      actor.profile = null;
      return json(res, 204, null);
    }
  }
  return json(res, 404, { error: 'not_found' });
}
const server = createServer((request, response) => {
  route(request, response).catch(() =>
    json(response, 500, { error: 'fixture_error' }),
  );
});
server.listen(3101, '127.0.0.1');
