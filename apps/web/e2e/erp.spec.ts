import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

const shop = '66666666-6666-4666-8666-666666666666';

test('ERP is a paid add-on and every setup and stock screen fits phones and desktops', async ({
  page,
}, info) => {
  await signIn(page);
  await page.goto('/erp?shop=' + shop);
  await expect(
    page.getByRole('heading', { name: 'Multi-store ERP is a paid add-on' }),
  ).toBeVisible();
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.reload();
  const tabs: [string, string][] = [
    ['Legal entities', 'Add legal entity'],
    ['Stores & warehouses', 'Add store or warehouse'],
    ['Document numbers', 'Add numbering series'],
    ['Period locks', 'Close a period'],
    ['Items', 'New style (size × colour grid)'],
    ['Vendors', 'Add vendor'],
    ['Purchasing', 'New purchase order or direct receipt'],
    ['Transfers', 'Send stock'],
    ['Stock', 'Stock book'],
  ];
  for (const [tab, heading] of tabs) {
    await page.getByRole('button', { name: tab, exact: true }).click();
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    expect(
      await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(tab.replace(/\W+/g, '-') + '.png'),
      fullPage: true,
    });
  }
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  // GST Rule 46: the numbering form refuses numbers longer than 16 characters.
  await page
    .getByRole('button', { name: 'Document numbers', exact: true })
    .click();
  await page.getByLabel('Prefix').fill('MUM/2627/ABC');
  await expect(page.getByText('too long for GST')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();

  // Size x colour grid preview and the GST band for the MRP.
  await page.getByRole('button', { name: 'Items', exact: true }).click();
  await page
    .getByLabel('Colours (comma separated)')
    .fill('Black, Navy, Off White');
  await page.getByLabel('MRP ₹').fill('2999');
  await expect(page.getByText('12 SKUs will be created')).toBeVisible();
  await expect(page.getByText(/18% GST/)).toBeVisible();

  // Receiving a transfer with a shortage demands a reason.
  await page.getByRole('button', { name: 'Transfers', exact: true }).click();
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await page.getByLabel('Received').fill('29');
  await expect(page.getByLabel('Shortage reason')).toBeVisible();
  await page.screenshot({
    path: info.outputPath('receive-shortage.png'),
    fullPage: true,
  });

  await page.goto('/hi/erp?shop=' + shop);
  await expect(
    page.getByRole('button', { name: 'कानूनी इकाइयाँ' }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath('hindi.png'), fullPage: true });
});
