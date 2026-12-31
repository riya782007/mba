import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

test('the plan follows the selected shop and a change of shop needs fresh agreement', async ({
  page,
}, info) => {
  const shops = ['Sample East', 'Sample West'].map((name) => ({
    id: randomUUID(),
    name,
    status: 'active',
    features: ['ai_labels', 'billing', 'website_retail', 'website_trade'],
    owner: true,
    days: 0,
    trialEnd: '2026-12-01',
    version: 1,
  }));
  const [east, west] = shops;
  if (!east || !west) throw Error('Two shops required');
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
    net: (i + 1) * 100000,
    amount: (i + 1) * 100000,
    version: 1,
  }));
  await signIn(page);
  await page.route('**/api/me/access', (r) =>
    r.fulfill({ json: { shops, prices } }),
  );
  const reads: string[] = [];
  const period = new Date();
  period.setMonth(period.getMonth() + 1);

  await page.route('**/api/me/plan/*', (r) => {
    const shop = shops.find((s) => r.request().url().endsWith(s.id));
    if (!shop) throw Error('Unknown shop requested');
    reads.push(shop.name);
    return r.fulfill({
      json: {
        shop,
        prices,
        subscriptions: ['website', 'labels_billing'].map((code, i) => ({
          id: randomUUID(),
          code,
          status: 'active',
          method: 'razorpay',
          amount: (i + 1) * 100000,
          date: '2026-12-01',
          periodEnd: period.toISOString(),
          accessEnd: period.toISOString(),
          next: null,
          invoice: null,
        })),
        usage: [
          { metric: 'ai', units: shop === west ? 23 : 8 },
          { metric: 'stickers', units: shop === west ? 46 : 10 },
        ],
        terms: {
          current: '2026-10-01',
          accepted: '2026-10-01',
          at: '2026-12-01',
        },
      },
    });
  });
  const checkout: string[] = [];
  await page.route('**/api/me/checkout', (r) => {
    checkout.push(r.request().url());
    return r.abort();
  });
  await page.goto('/en/account/plan?shop=' + west.id);
  const picker = page.getByRole('combobox', { name: 'Shop', exact: true });
  await expect(picker).toHaveValue(west.id);
  await expect(page.locator('.planUsage')).toContainText('23');
  await expect(page.getByRole('heading', { name: 'Agreement' })).toBeVisible();
  await expect(page.locator('.planPeriod')).toHaveCount(2);
  await expect(page.locator('.planPeriod strong').first()).toHaveCSS(
    'display',
    'inline',
  );
  await expect(page.locator('.planPeriod').first()).toContainText(
    'Website add-on',
  );
  await expect(page.locator('.planPeriod').last()).toContainText(
    'Labels + Billing',
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath('plan.png'), fullPage: true });
  await picker.selectOption(east.id);
  await expect(page.locator('.planUsage')).toContainText('8');
  await expect(page.locator('.planUsage')).not.toContainText('23');
  await picker.selectOption(west.id);
  await page.getByRole('link', { name: 'Change plan' }).click();
  await expect(picker).toHaveValue(west.id);
  await expect(
    page.getByText(/Website access is sold separately/),
  ).toBeVisible();
  const agreement = page.locator('.plansAgree input[type=checkbox]');
  await page.screenshot({
    path: info.outputPath('compare.png'),
    fullPage: true,
  });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await agreement.check();
  await page.getByRole('button', { name: /Jewellery Suite/ }).click();
  await expect(agreement).not.toBeChecked();
  await expect(page.locator('.fit-detail')).toContainText('7,000');
  await agreement.check();
  await page.locator('.choice-helper > summary').click();
  const helper = page.locator('.nv-fit');
  for (const name of [/Shop POS/, /ERP & branches/, /Website/])
    await helper.getByRole('button', { name }).click();
  await expect(helper.locator('.nv-suggestion')).toContainText('₹11,000/month');
  await helper.getByRole('button', { name: /Review base plan/ }).click();
  await expect(agreement).not.toBeChecked();
  await agreement.check();
  const setupTerms = page.locator('.setupPay input[type=checkbox]');
  await setupTerms.check();
  await page.getByText('Stock import, up to 2,000 items').click();
  await expect(setupTerms).not.toBeChecked();
  await setupTerms.check();
  await picker.selectOption(east.id);
  await expect(setupTerms).not.toBeChecked();
  await expect(page.locator('.setupSum')).toContainText('₹10,000');
  await expect(
    helper.locator('.nv-needs button[aria-pressed=true]'),
  ).toHaveCount(0);
  await expect(agreement).not.toBeChecked();
  await page.goto('/en/account/plan?shop=' + randomUUID());
  const warning = page.locator('.planPage').getByRole('alert');
  await expect(warning).toHaveText('Open your shop first to see its plan.');
  await expect(warning).toBeVisible();
  expect(reads).toEqual(['Sample West', 'Sample East', 'Sample West']);
  expect(checkout).toEqual([]);
});
