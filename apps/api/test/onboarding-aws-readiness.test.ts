import { randomUUID } from 'node:crypto';

import { S3Client } from '@aws-sdk/client-s3';
import type { DocumentRow } from '@mba/billing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  classifyDocument,
  summarizeExceptions,
} from '../../web/components/billing/history';
import {
  buildDesignOnboardingBatch,
  buildNormalizedCountCsv,
  detectMigrationPreset,
  parseCsvRows,
} from '../../web/components/catalogue/migration';
import {
  computeTraderRoi,
  CUSTOM_AUTOMATIONS,
  NEWVORA_CONTACT,
  PACKAGE_TIERS,
  WORKFLOW_CHAIN,
} from '../../web/components/trader-model';
import { media } from '../src/catalogue-media';
import { configuration, photos, resolveVisionOrder } from '../src/vision';
import { isPreviewMode } from '../src/website-catalogue';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('AWS hybrid readiness (Bedrock India vision, S3 org/ prefix, SSE-S3 default)', () => {
  it('enables Bedrock India vision via AI_PROVIDER=bedrock without cross-region flag', () => {
    vi.stubEnv('AI_ALLOW_CROSS_REGION', 'false');
    expect(configuration('bedrock')).toBeUndefined();

    vi.stubEnv('AI_PROVIDER', 'bedrock');
    expect(configuration('bedrock')).toEqual({
      model: 'in.anthropic.claude-haiku-4-5-20251001-v1:0',
      price: 12000,
    });
  });

  it('stores purchase bill uploads under org/<org_id>/bills/ and uses AES256 by default for catalogue photos', async () => {
    const org = randomUUID();
    const user = randomUUID();
    const insertedSql: string[] = [];
    const sendSpy = vi
      .spyOn(S3Client.prototype, 'send')
      .mockResolvedValue({} as never);

    vi.stubEnv('MBA_FILES_BUCKET', 'mba-dev-files-test');
    const sharpMod = await import('sharp');
    const png120 = (
      await sharpMod
        .default({
          create: { width: 120, height: 120, channels: 3, background: 'white' },
        })
        .png()
        .toBuffer()
    ).toString('base64');

    const tx = {
      execute: vi.fn(async (q: unknown) => {
        insertedSql.push(JSON.stringify(q));
        return { rowCount: 1, rows: [] };
      }),
      insert: vi.fn(() => ({
        values: vi.fn().mockResolvedValue(undefined),
      })),
    };
    const billRes = await photos(
      { action: 'upload', data: png120 },
      async (fn) =>
        fn({
          tx: tx as never,
          org,
          user,
          platform: randomUUID(),
          request: 'req-1',
          level: 'full',
          config: { consent: true, paidLimit: 300, margin: null },
        } as never),
      randomUUID(),
      'hash',
    );
    expect(billRes).toHaveProperty('id');
    expect(insertedSql.join(' ')).toContain(`org/${org.toLowerCase()}/bills/`);
    const billPut = (
      sendSpy.mock.calls[0]?.[0] as {
        input?: {
          Bucket?: string;
          Key?: string;
          ServerSideEncryption?: string;
        };
      }
    )?.input;
    expect(billPut?.Bucket).toBe('mba-dev-files-test');
    expect(billPut?.Key).toMatch(
      new RegExp(`^org/${org.toLowerCase()}/bills/.+\\.jpg$`),
    );

    // Check catalogue-media ServerSideEncryption defaults to AES256 (SSE-S3) on hybrid
    const variantId = randomUUID();
    await media(
      {
        org,
        op: randomUUID(),
        need: vi.fn(),
        conflict: () => {
          throw new Error('CONFLICT');
        },
        rows: vi.fn().mockResolvedValueOnce([
          {
            id: variantId,
            version: 1,
            photo: '',
            item: 'Ring',
            code: 'R1',
            rate: 10000,
            style: 'Kundan',
            color: 'Gold',
            pack: 1,
          },
        ]),
        record: vi.fn().mockResolvedValue({ ok: true }),
      } as never,
      { action: 'photo', variant: variantId, version: 1, data: png120 },
    );
    expect(sendSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    const putInput = (
      sendSpy.mock.calls[sendSpy.mock.calls.length - 1]?.[0] as {
        input?: { Bucket?: string; ServerSideEncryption?: string };
      }
    )?.input;
    expect(putInput?.Bucket).toBe('mba-dev-files-test');
    expect(putInput?.ServerSideEncryption).toBe('AES256');
  });
});

describe('website 7-day preview mode gating', () => {
  it('enables preview mode only when active website entitlements are preview grants', async () => {
    const txPreview = {
      execute: vi.fn().mockResolvedValueOnce({ rows: [{ preview: true }] }),
    };
    expect(await isPreviewMode(txPreview as never)).toBe(true);

    const txFull = {
      execute: vi.fn().mockResolvedValueOnce({
        rows: [{ preview: true }, { preview: false }],
      }),
    };
    expect(await isPreviewMode(txFull as never)).toBe(false);

    const txNone = {
      execute: vi.fn().mockResolvedValueOnce({ rows: [] }),
    };
    expect(await isPreviewMode(txNone as never)).toBe(false);
  });
});

describe('POS owner audit & discount-leak guard', () => {
  const baseSnap = {
    counter: 'Main',
    salesperson: 'Ramesh',
    tier: 'retail' as const,
    tax: 'inclusive' as const,
    seller: {
      name: 'Pearl House',
      phone: '9876543210',
      address: 'Connaught Place',
      state: '07',
      gstin: '',
    },
    discount: 0,
    fixed: 0,
    packing: 0,
    courier: 0,
    adjustment: 0,
    tcs: 0,
    totals: {
      subtotal: 100000,
      goods: 85000,
      base: 82524,
      cgst: 1238,
      sgst: 1238,
      igst: 0,
      grand: 85000,
      round: 0,
      lines: [],
    },
    lines: [
      {
        variant: 'v1',
        rack: 'r1',
        pieces: 1,
        rate: 100000,
        sku: 'K1',
        name: 'Kundan Set',
        colour: 'Gold',
        location: 'A1',
        article: 'K1',
        bps: 300,
        hsn: '7117',
      },
    ],
  };

  it('flags high discounts, voids, and returns per salesperson', () => {
    const docs: DocumentRow[] = [
      {
        id: 'd1',
        version: 1,
        state: 'final',
        number: 'INV-1',
        kind: 'cash',
        total: 85000,
        date: '2026-12-14T10:00:00Z',
        source: null,
        returned: {},
        due: 0,
        reason: null,
        snapshot: { ...baseSnap, salesperson: 'Ramesh' },
      },
      {
        id: 'd2',
        version: 1,
        state: 'void',
        number: 'INV-2',
        kind: 'gst',
        total: 100000,
        date: '2026-12-14T11:00:00Z',
        source: null,
        returned: {},
        due: 0,
        reason: 'Wrong item',
        snapshot: {
          ...baseSnap,
          salesperson: 'Suresh',
          totals: { ...baseSnap.totals, goods: 100000, grand: 100000 },
        },
      },
      {
        id: 'd3',
        version: 1,
        state: 'final',
        number: 'CN-1',
        kind: 'return',
        total: 50000,
        date: '2026-12-14T12:00:00Z',
        source: 'd1',
        returned: {},
        due: 0,
        reason: 'Customer exchange',
        snapshot: {
          ...baseSnap,
          salesperson: 'Suresh',
          totals: { ...baseSnap.totals, goods: 50000, grand: 50000 },
        },
      },
    ];

    const firstDoc = docs[0];
    if (!firstDoc) throw new Error('missing first document');
    expect(classifyDocument(firstDoc)).toMatchObject({
      discountPaise: 15000,
      discountPct: 15,
      isDiscounted: true,
      isHighDiscount: true,
    });
    const summary = summarizeExceptions(docs);
    expect(summary.discountedCount).toBe(1);
    expect(summary.highDiscountCount).toBe(1);
    expect(summary.totalDiscountPaise).toBe(15000);
    expect(summary.voidCount).toBe(1);
    expect(summary.returnCount).toBe(1);
    expect(summary.staff[0]).toMatchObject({
      staff: 'Ramesh',
      discountPaise: 15000,
      highDiscounts: 1,
    });
    expect(summary.staff[1]).toMatchObject({
      staff: 'Suresh',
      voids: 1,
      returns: 1,
    });
  });
});

describe('Vyapar / Busy / Excel migration auto-mapper', () => {
  it('detects Vyapar/Busy headers, preserves leading zeros, rejects unsafe rows, and builds batches', () => {
    const raw =
      'Item Code,Item Name,Category,Colour,Sale Price,Opening Stock Qty\n' +
      '"00101","Kundan Choker, Pearl","Necklaces","Gold",1850,6\n' +
      '"=EVIL","Formula Row","Rings","Silver",500,2\n' +
      '"00102","Meera Jhumka","Earrings","Ruby",650,-3\n';
    const rows = parseCsvRows(raw);
    expect(rows).toHaveLength(4);

    const detected = detectMigrationPreset(rows[0] ?? []);
    expect(detected.preset).toBe('vyapar');

    const countOut = buildNormalizedCountCsv(rows, detected.mapping, 'A1');
    expect(countOut.rows).toEqual([
      { line: 2, sku: '00101', rack: 'A1', pieces: 6 },
    ]);
    expect(countOut.errors).toHaveLength(2);
    expect(countOut.csv).toBe('sku,rack,pieces\n"00101","A1",6');

    const designs = buildDesignOnboardingBatch(rows, detected.mapping, {
      supplier: 'CP Opening',
      category: 'Jewellery',
      colour: 'Gold',
      rackId: 'r-1',
      rackCode: 'A1',
    });
    expect(designs.items).toEqual([
      {
        line: 2,
        sku: '00101',
        article: '00101',
        name: 'Kundan Choker, Pearl',
        supplier: 'CP Opening',
        category: 'Necklaces',
        colour: 'Gold',
        ratePaise: 185000,
        pieces: 6,
        rackId: 'r-1',
      },
    ]);
    expect(designs.errors).toHaveLength(2);
  });
});

describe('Purchase reader routing', () => {
  it('will not send a bill or diagnostic to old provider keys even when Bedrock is unavailable', () => {
    vi.stubEnv('AI_PHOTO_ORDER', 'gemini,openai,groq,meta');
    vi.stubEnv('AI_ALLOW_CROSS_REGION', 'true');
    for (const key of [
      'OPENAI_API_KEY',
      'GEMINI_API_KEY',
      'GROQ_API_KEY',
      'META_API_KEY',
    ])
      vi.stubEnv(key, 'offline');
    for (const mode of [undefined, 'fake', 'invalid', 'bedrock']) {
      vi.stubEnv('AI_PROVIDER', mode);
      expect(resolveVisionOrder()).toEqual(
        mode === 'bedrock' ? ['bedrock'] : [],
      );
      for (const provider of ['gemini', 'openai', 'groq', 'meta'] as const)
        expect(configuration(provider)).toBeUndefined();
    }
    vi.stubEnv('LABEL_BEDROCK_PAISE_PER_MILLION', '0');
    expect(resolveVisionOrder()).toEqual([]);
    vi.stubEnv('LABEL_BEDROCK_PAISE_PER_MILLION', '10000');
    vi.stubEnv('AI_ALLOW_CROSS_REGION', 'false');
    vi.stubEnv('AWS_REGION', 'us-east-1');
    expect(resolveVisionOrder()).toEqual([]);
  });
});

describe('Trader ROI, ₹2k/₹5k/₹8k tier progression & Newvora contact metadata', () => {
  it('computes ROI payback and recommends labels -> labels_billing -> combo', () => {
    const starter = computeTraderRoi({
      weeklyPurchaseBills: 4,
      dailyCounterBills: 2,
      dailyCounterSalesInr: 6000,
    });
    expect(starter.recommendedTier).toBe('labels');
    expect(starter.hoursSavedPerMonth).toBeGreaterThan(5);

    const mid = computeTraderRoi({
      weeklyPurchaseBills: 6,
      dailyCounterBills: 8,
      dailyCounterSalesInr: 20000,
    });
    expect(mid.recommendedTier).toBe('labels_billing');
    expect(mid.paybackMultiple5k).toBeGreaterThanOrEqual(1);

    const high = computeTraderRoi({
      weeklyPurchaseBills: 10,
      dailyCounterBills: 25,
      dailyCounterSalesInr: 60000,
    });
    expect(high.recommendedTier).toBe('combo');
    expect(high.totalMonthlyValueInr).toBeGreaterThan(8000);
  });

  it('defines 2k/5k/8k plans, 4 connected workflow stages, and verified Newvora contact without WhatsApp', () => {
    expect(PACKAGE_TIERS.map((p) => [p.code, p.priceNetInr])).toEqual([
      ['labels', 2000],
      ['labels_billing', 5000],
      ['combo', 8000],
    ]);
    expect(WORKFLOW_CHAIN.map((w) => w.feature)).toEqual([
      'ai_labels',
      'billing',
      'catalogue_stock',
      'website_retail',
    ]);
    expect(CUSTOM_AUTOMATIONS).toHaveLength(5);
    expect(NEWVORA_CONTACT.phoneDisplay).toBe('+91 83770 62790');
    expect(NEWVORA_CONTACT.email).toBe('riya@newvora.in');
    expect(NEWVORA_CONTACT.bookingHref).toBe(
      'https://calendly.com/ry342315/30min',
    );
    const serialized = JSON.stringify({
      NEWVORA_CONTACT,
      PACKAGE_TIERS,
      WORKFLOW_CHAIN,
      CUSTOM_AUTOMATIONS,
    }).toLowerCase();
    expect(serialized).not.toContain('whatsapp');
    expect(serialized).not.toContain('wa.me');
  });
});
