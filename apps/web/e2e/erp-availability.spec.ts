import { readFile } from 'node:fs/promises';

import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';
test('Buyer compares in-stock demand with calendar days for each size', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto(
    '/erp?shop=66666666-6666-4666-8666-666666666666&tab=planning',
  );
  const plan = page.getByRole('region', { name: 'Purchase planning' });
  await plan.getByLabel('Demand basis').selectOption('available');
  await plan.getByLabel('Lead time (days)').fill('7');
  await plan.getByRole('button', { name: 'Show suggestions' }).click();
  await expect(plan.getByText('In-stock rate used · 1 / 2')).toBeVisible();
  await expect(plan.getByText('Calendar 28')).toBeVisible();
  await expect(plan.getByText('₹13,800.00').first()).toBeVisible();
  const downloading = page.waitForEvent('download');
  await plan.getByRole('button', { name: 'Export stock cover' }).click();
  const data = await readFile(await (await downloading).path(), 'utf8');
  expect(data).toContain('TEE101-M-BLACK,M,Black,PCS');
  expect(data).toContain('28.000,14,14,28.000,56.000,5.000,46.000');
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .include('.purchasePlan')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await plan.screenshot({ path: info.outputPath('availability.png') });
  await plan.getByLabel('Demand basis').selectOption('calendar');
  await expect(plan.getByText('Calendar 28')).toHaveCount(0);
  await plan.getByRole('button', { name: 'Show suggestions' }).click();
  await expect(plan.getByText('₹5,400.00').first()).toBeVisible();
});
