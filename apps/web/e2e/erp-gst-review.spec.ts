import { readFile } from 'node:fs/promises';

import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

test('GSTR-2B review keeps exceptions, protects CSV and clears stale results', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=66666666-6666-4666-8666-666666666666&tab=gst');
  await page.getByRole('button', { name: 'GSTR-2B match' }).click();
  await page.getByLabel('Return month').fill('2026-12');
  const upload = async (text: string) =>
    page.getByLabel(/GSTR-2B file/).setInputFiles({
      name: 'test.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(text),
    });
  const sample =
    'gstin,invoice,taxable,tax,ims\n33AAPFU0939F1Z2,TK/2026/0042,3100,155,pending';
  await upload(
    sample + '\n33AAPFU0939F1Z2,=X11,100,5,\n33AAPFU0939F1Z2,X-011,100,5,',
  );
  const table = page.getByRole('region', { name: 'GSTR-2B comparison' });
  await expect(table.getByRole('cell', { name: 'Ambiguous' })).toHaveCount(2);
  await expect(table.getByText('Review credit')).toBeVisible();
  await expect(page.getByText('₹155.00', { exact: true })).toBeVisible();
  await page.getByLabel('Supplier exceptions').selectOption('33AAPFU0939F1Z2');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export exceptions (3)' }).click();
  const data = await readFile(await (await download).path(), 'utf8');
  expect(data).toContain('credit_review,PU/00001');
  expect(data).toContain("'=X11");
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.screenshot({
    path: info.outputPath('review.png'),
    fullPage: true,
  });
  await upload(sample + '\ninvalid');
  await expect(page.locator('.erpWarn[role=alert]')).toContainText(
    'Check the B2B file',
  );
  await expect(table).toHaveCount(0);
  await upload(
    JSON.stringify({ data: { rtnprd: '112026', docdata: { b2b: [] } } }),
  );
  await expect(page.locator('.erpWarn[role=alert]')).toContainText(
    'another return month',
  );
  await upload(sample);
  await expect(table.getByText('Review credit')).toBeVisible();
  await page.getByLabel('Return month').fill('2026-11');
  await expect(table).toHaveCount(0);
});
