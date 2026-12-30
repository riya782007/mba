import { randomUUID } from 'node:crypto';

import { expect, type Page, test } from '@playwright/test';

import { signIn } from './sign-in';

const day = 86_400_000;
const prices = [
  'labels',
  'labels_billing',
  'combo',
  'website',
  'build',
  'erp',
  'erp_suite',
].map((code, i) => ({
  code,
  net: code === 'build' ? 1_500_000 : (i + 1) * 300_000,
  amount: code === 'build' ? 1_500_000 : (i + 1) * 300_000,
  version: 1,
}));

async function setup(page: Page, paused: boolean) {
  const shop = {
    id: randomUUID(),
    name: 'Sample Sadar',
    status: 'active',
    features: ['ai_labels', 'billing'],
    owner: true,
    days: 0,
    trialEnd: '2026-12-01T00:00:00.000Z',
    version: 1,
  };
  const sub = {
    id: randomUUID(),
    code: 'labels_billing',
    status: paused ? 'paused' : 'charged',
    method: 'razorpay',
    amount: 500_000,
    date: '2026-12-01T10:00:00.000Z',
    periodEnd: new Date(Date.now() + 2 * day).toISOString(),
    accessEnd: new Date(Date.now() + 5 * day).toISOString(),
    next: null,
    invoice: null,
    version: 3,
  };
  await signIn(page);
  await page.route('**/api/me/access', (r) =>
    r.fulfill({ json: { shops: [shop], prices } }),
  );
  await page.route('**/api/me/plan/*', (r) =>
    r.fulfill({
      json: {
        shop,
        prices,
        subscriptions: [sub],
        reminders: paused
          ? [
              {
                kind: 'resuming',
                date: new Date(Date.now() + 4 * day).toISOString(),
                amount: 500_000,
                code: 'labels_billing',
              },
            ]
          : [
              {
                kind: 'renewal',
                date: sub.periodEnd,
                amount: 500_000,
                code: 'labels_billing',
              },
            ],
        pause: paused
          ? {
              used: 26,
              left: 64,
              resumeAt: new Date(Date.now() + 4 * day).toISOString(),
            }
          : { used: 20, left: 70, resumeAt: null },
        seller: {
          name: 'Newvora',
          address: '13-I Pocket 4, Mayur Vihar Phase 3, Delhi 110096',
          gstin: null,
          email: 'riya@newvora.in',
          phone: '+91 83770 62790',
        },
        buyer: {
          name: 'Sample Sadar Traders',
          address: 'Rui Mandi, Sadar Bazar, Delhi 110006',
          gstin: null,
        },
        usage: [],
        terms: {
          current: '2026-12-30',
          accepted: '2026-12-30',
          at: '2026-12-30T10:00:00.000Z',
        },
      },
    }),
  );
  const sent: unknown[] = [];
  await page.route('**/api/me/plan-action', (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill({ json: { ok: true } });
  });
  return { shop, sub, sent };
}

test('owner sees reminders, pauses autopay and prints a receipt and the agreement', async ({
  page,
}, info) => {
  const { shop, sub, sent } = await setup(page, false);
  await page.goto('/en/account/plan?shop=' + shop.id);
  await expect(page.locator('.planReminder')).toContainText(
    'will be charged by autopay',
  );
  await expect(page.getByText('Used this year: 20 days')).toBeVisible();
  const pick = page.getByRole('combobox', { name: 'Pause for' });
  // 70 days left: 90 is not offered.
  await expect(pick.locator('option')).toHaveText([
    '7 days',
    '15 days',
    '30 days',
    '45 days',
    '60 days',
  ]);
  await pick.selectOption('15');
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Pause plan' }).click();
  await expect(page.getByRole('status')).toHaveText('Done.');
  expect(sent).toEqual([
    {
      shop: shop.id,
      action: 'pause',
      id: sub.id,
      version: sub.version,
      days: 15,
    },
  ]);
  await page.screenshot({
    path: info.outputPath('billing.png'),
    fullPage: true,
  });
  await page.getByRole('link', { name: /Receipt NV-/ }).click();
  await expect(
    page.getByRole('heading', { name: 'Payment receipt' }),
  ).toBeVisible();
  await expect(page.locator('.planDocPaper')).toContainText(
    'Sample Sadar Traders',
  );
  await expect(page.locator('.planDocPaper tfoot')).toContainText('5,000');
  await expect(page.locator('.planDocPaper')).toContainText(
    'not registered for GST',
  );
  await page.screenshot({ path: info.outputPath('receipt.png') });
  await page.goto('/en/account/plan/agreement?shop=' + shop.id);
  await expect(
    page.getByRole('heading', { name: 'Subscription agreement' }),
  ).toBeVisible();
  await expect(page.locator('.planDocTerms')).toContainText(
    'up to 90 days in any 12 months',
  );
  await expect(page.locator('.planDocTerms')).toContainText('₹5,000.00/month');
});

test('a paused plan shows when it resumes and can resume early', async ({
  page,
}) => {
  const { shop, sub, sent } = await setup(page, true);
  await page.goto('/en/account/plan?shop=' + shop.id);
  await expect(page.locator('.planReminder')).toContainText('resumes on');
  await page.getByRole('button', { name: 'Resume now' }).click();
  await expect(page.getByRole('status')).toHaveText('Done.');
  expect(sent).toEqual([
    { shop: shop.id, action: 'resume', id: sub.id, version: sub.version },
  ]);
});

test('setup fee adds up from what the shop picks, capped at ₹40,000', async ({
  page,
}, info) => {
  const { shop } = await setup(page, false);
  await page.goto('/en/plans?shop=' + shop.id);
  const total = page.locator('.setupTotal');
  await expect(total.locator('.setupSum')).toContainText('₹10,000');
  await page.getByText('Stock import, up to 2,000 items').click();
  await page
    .getByRole('combobox', { name: 'Extra sticker formats' })
    .selectOption('2');
  await page.getByText('WhatsApp number and messages').click();
  await expect(total.locator('.setupSum')).toContainText('₹17,500');
  // The website line uses the live website build price.
  await page.getByText('Shop website setup').click();
  await expect(total.locator('.setupSum')).toContainText('₹32,500');
  await page.getByText('Ad sales tracking (Meta)').click();
  await page.getByText("Accountant's Tally or Busy format").click();
  await expect(total.locator('.setupSum')).toContainText(
    'An expert will plan it with you',
  );
  await expect(page.locator('.fit-who')).toBeVisible();
  await expect(page.locator('.fit-payback')).toBeVisible();
  await page.screenshot({ path: info.outputPath('plans.png'), fullPage: true });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
