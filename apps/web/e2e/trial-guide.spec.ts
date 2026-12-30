import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

test('a verified trial opens five manual chapters and the CTA reuses the account', async ({
  page,
}, info) => {
  await page.goto('/');
  const start = page
    .getByRole('link', { name: /Start 14-day free trial/ })
    .first();
  await start.click();
  await expect(page).toHaveURL(/\/signup\?/);
  await page
    .getByLabel('Email code')
    .fill(await page.locator('#test-code').innerText());
  await page.getByRole('button', { name: 'Verify code' }).click();
  await page.getByLabel('Shop name').fill('Kesar Jewels');
  await page.getByLabel('Mobile').fill('9876543210');
  await page.getByRole('button', { name: 'Start free trial' }).click();
  await expect(page.getByText(/Trial · 14 days/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('trial.png'), fullPage: true });
  await page.locator('.traderShopHead .manual-link').click();
  await expect(page.locator('#manual > details > summary')).toHaveCount(5);
  await expect(page.locator('#manual')).toContainText('Included in your trial');
  await page.locator('#manual > details > summary').first().click();
  await page
    .locator('#manual')
    .screenshot({ path: info.outputPath('manual.png') });
  await page.goto('/');
  await start.click();
  await expect(page).toHaveURL(/\/orgs$/);
  await expect(page.getByText(/Trial · 14 days/)).toHaveCount(1);
  await expect(
    page.getByRole('button', { name: 'Start free trial' }),
  ).toHaveCount(0);
});

test('manual follows current shop grants, ignores unavailable topics and clears search on switch', async ({
  page,
}) => {
  const make = (name: string, features: string[], owner = true) => ({
    id: randomUUID(),
    name,
    status: 'active',
    features,
    owner,
    trialEnd: '2026-12-01',
    days: 0,
    version: 1,
  });
  const labels = make('Lotus', ['ai_labels']);
  const erp = make('Palace', ['erp']);
  const staff = make('Staff', ['billing', 'website_retail'], false);
  const locked = { ...make('Dormant', ['billing']), status: 'locked' };
  const suspended = { ...make('Suspended', ['billing']), suspended: true };
  const trade = make('Trade', ['website_trade']);
  const shops = [labels, erp, staff, locked, suspended, trade];
  await signIn(page);
  await page.route('**/api/me/access', (r) =>
    r.fulfill({ json: { shops, prices: [] } }),
  );
  await page.goto('/en/account?shop=' + labels.id + '&topic=erp#manual');
  const chapters = page.locator('#manual > details > summary');
  const select = page.getByLabel('Shop for manual');
  await expect(chapters).toHaveText(['AI Labels']);
  await page.getByLabel('Search manual').fill('barcode');
  await expect(
    page.locator('#manual h3').filter({ hasText: 'barcode or QR' }),
  ).toBeVisible();
  await select.selectOption(erp.id);
  await expect(page.getByLabel('Search manual')).toHaveValue('');
  await expect(chapters).toHaveText(['Retail ERP']);
  await expect(page.locator('#manual details a')).toHaveAttribute(
    'href',
    '/en/erp?shop=' + erp.id,
  );
  await select.selectOption(staff.id);
  await expect(chapters).toHaveText(['Counter Billing POS']);
  await expect(page.locator('#manual a[href*="/account/plan"]')).toHaveCount(0);
  for (const shop of [locked, suspended]) {
    await select.selectOption(shop.id);
    await expect(chapters).toHaveCount(0);
    await expect(page.locator('#manual')).toContainText('No active tools');
  }
  await select.selectOption(trade.id);
  await expect(chapters).toHaveText(['Online Storefront']);
  await page.goto('/en/account?shop=' + randomUUID() + '#manual');
  await expect(select).toHaveValue('');
  await expect(chapters).toHaveCount(0);
  await page.goto('/hi/account?shop=' + labels.id + '#manual');
  await expect(chapters).toHaveText(['AI लेबल']);
  await page.getByLabel('गाइड खोजें').fill('बारकोड');
  await expect(page.locator('#manual')).toContainText('मार्जिन');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
});

test('public helper calculates from the trader’s own figures in both numeral systems', async ({
  page,
}, info) => {
  await page.goto('/');
  const helper = page.locator('.nv-fit');
  await helper.getByRole('button', { name: /Print labels/ }).click();
  await helper.locator('summary').click();
  await helper.getByLabel('Minutes saved per day').fill('३०');
  await helper.getByLabel('Value of one hour').fill('300');
  await expect(helper.locator('output')).toContainText('24 minutes/day');
  await expect(helper.locator('output')).toContainText('₹900');
  await helper
    .locator('..')
    .screenshot({ path: info.outputPath('choice.png') });
  await helper.getByRole('button', { name: /ERP & branches/ }).click();
  await helper.getByRole('button', { name: /Website/ }).click();
  await expect(helper.locator('.nv-suggestion')).toContainText('₹15,000/month');
  await expect(helper.locator('output')).toContainText('Below monthly fee');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
});
