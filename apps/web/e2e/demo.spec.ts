import { expect, test } from '@playwright/test';

test('live demo runs on sample data and menu links open their tool', async ({
  page,
}) => {
  await page.goto('/en/demo');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'See it work.',
  );

  // Scan to bill: the unstocked third item still bills and shows short.
  await page.locator('.dm-tabs button', { hasText: 'Scan to bill' }).click();
  const scan = page.getByRole('button', { name: /Scan next sticker/ });
  for (let i = 0; i < 3; i++) await scan.click();
  await expect(page.locator('.dm-pos')).toContainText('0 · short 1');
  await expect(page.locator('.dm-pos-total')).toContainText('₹46,300');

  // Only the owner settles a shortfall.
  await page
    .locator('.dm-tabs button', { hasText: 'Owner settles stock' })
    .click();
  await page.getByRole('button', { name: 'Settle shortfall' }).click();
  await expect(page.getByRole('status')).toContainText('Only the shop owner');
  await page.getByRole('button', { name: 'Owner', exact: true }).click();
  await page.getByRole('button', { name: 'Settle shortfall' }).click();
  await expect(page.getByRole('status')).toContainText('Settled');

  // A tool named in the link opens directly.
  await page.goto('/en/demo#whatsapp');
  await expect(
    page.locator('.dm-tabs button[aria-pressed="true"]'),
  ).toContainText('WhatsApp bills');
});
