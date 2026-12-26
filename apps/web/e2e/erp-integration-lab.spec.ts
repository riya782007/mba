import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

test('provider sandbox stays local through replay, timeout, withdrawal and reset', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  const target = '/erp?shop=66666666-6666-4666-8666-666666666666&tab=reports';
  await page.goto(target);
  await page.locator('summary').filter({ hasText: 'Provider sandbox' }).click();
  const lab = page.getByRole('region', { name: 'Provider sandbox' });
  await expect(lab).toBeVisible();
  const calls: string[] = [];
  page.on('request', (req) => {
    if (['xhr', 'fetch'].includes(req.resourceType())) calls.push(req.url());
  });
  const click = (name: string) =>
    lab.getByRole('button', { name, exact: true }).click();
  await lab.getByLabel('Pieces').selectOption('40');
  await click('Import order');
  await expect(lab.getByRole('status')).toContainText('Insufficient stock');
  await lab.getByLabel('Pieces').selectOption('24');
  await click('Import order');
  await click('Replay order');
  await expect(lab.getByText('12 / 36')).toBeVisible();
  await click('Bad GSTIN');
  await expect(lab.getByRole('status')).toContainText('rejected');
  await click('Simulate IRP timeout');
  for (const name of [
    'Test invoice',
    'Cancel order',
    'Use portal B',
    'Test e-way bill',
  ]) {
    await expect(lab.getByRole('button', { name, exact: true })).toBeDisabled();
  }
  await click('Receipt mismatch');
  await expect(lab.getByRole('status')).toContainText('mismatch');
  await click('Still unknown');
  await expect(lab.getByRole('status')).toContainText('unknown');
  await click('Confirmed absent');
  await click('Use portal B');
  await expect(lab.getByText(/IRP B/)).toBeVisible();
  await click('Retry invoice');
  await expect(lab.getByRole('status')).toContainText('Already processed');
  await click('Test e-way bill');
  await expect(lab.getByText(/TEST-EWB-/)).toContainText('2026-12-26');
  await click('Timeout');
  await expect(lab.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await click('Wrong amount');
  await expect(lab.getByRole('status')).toContainText('does not match');
  await click('Check status');
  await expect(lab.getByText('Net credit ₹53,061.18')).toBeVisible();
  await click('Queue offer');
  await expect(lab.getByRole('status')).toContainText('blocked');
  await click('Opt in');
  await click('Queue offer');
  await click('Withdraw consent');
  await click('Simulate delivery');
  await expect(lab.getByRole('status')).toContainText('blocked');
  await click('Opt in');
  await click('Queue offer');
  await click('Simulate delivery');
  await expect(lab.getByRole('status')).toContainText(
    'Simulated delivery complete',
  );
  await lab.screenshot({ path: info.outputPath('provider-lab.png') });
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .include('.providerLab')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await click('Reset demo');
  await expect(lab.getByText('36 / 36')).toBeVisible();
  await click('Import order');
  await click('Simulate IRP timeout');
  await click('Already registered');
  await expect(lab.getByText(/IRP A/)).toBeVisible();
  await expect(
    lab.getByRole('button', { name: 'Test e-way bill' }),
  ).toBeEnabled();
  expect(calls).toEqual([]);
  await page.goto('/hi' + target);
  await page.locator('summary').filter({ hasText: 'प्रदाता सैंडबॉक्स' }).click();
  await page.getByRole('button', { name: 'ऑर्डर लें', exact: true }).click();
  await expect(page.locator('.providerLab').getByRole('status')).toContainText(
    'आरक्षित',
  );
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
});

test('marketplaces share available units and reduce listings before a simulated increase', async ({
  page,
}) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=66666666-6666-4666-8666-666666666666&tab=reports');
  await page.locator('summary').filter({ hasText: 'Provider sandbox' }).click();
  const lab = page.getByRole('region', { name: 'Provider sandbox' });
  const click = (name: string) =>
    lab.getByRole('button', { name, exact: true }).click();
  const calls: string[] = [];
  page.on('request', (req) => {
    if (['xhr', 'fetch'].includes(req.resourceType())) calls.push(req.url());
  });
  await lab
    .locator('summary')
    .filter({ hasText: 'Marketplace stock sync' })
    .click();
  await expect(lab.getByText('TEE-104 · 34 available')).toBeVisible();
  await click('Import order');
  await click('Replay order');
  await expect(lab.getByText('TEE-104 · 10 available')).toBeVisible();
  await expect(lab.getByText(/24 excess units listed/)).toBeVisible();
  await click('Simulate reductions');
  await expect(lab.getByText(/Listings in sync/)).toBeVisible();
  await click('Cancel order');
  await expect(lab.getByText(/3 to increase/)).toBeVisible();
  await click('Paste sample stock');
  const csv = lab.getByLabel(/Stock snapshot/);
  const header = 'SKU,Stock,Reserved,Buffer,Amazon,Flipkart,Myntra\n';
  await csv.fill(header + 'A,5,1,0,9,0,\na,1,0,0,1,1,1');
  await expect(lab.getByRole('alert')).toContainText('Row 3');
  await expect(
    lab.getByRole('button', { name: /Simulate reductions/ }),
  ).toHaveCount(0);
  await csv.fill(header + 'A,5,1,0,9,0,\nB,1,0,0,1,1,1');
  await click('Simulate reductions');
  await expect(csv).toHaveValue(header + 'A,5,1,0,2,0,\nB,1,0,0,1,0,0');
  await click('Simulate increases');
  await expect(csv).toHaveValue(header + 'A,5,1,0,2,2,\nB,1,0,0,1,0,0');
  await expect(lab.getByText(/Listings in sync/)).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .include('.channelStock')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await click('Reset demo');
  await expect(csv).toHaveCount(0);
  expect(calls).toEqual([]);
});
