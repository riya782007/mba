import { expect, test } from '@playwright/test';

test('overview, how it works and pricing are pages with working parts', async ({
  page,
}) => {
  await page.goto('/en');
  await expect(page.locator('a[href="/en/pricing"]').first()).toBeAttached();
  await page.goto('/en/pricing');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'Pay for the tools',
  );
  // Prices show at once; the website switch adds ₹3,000 to each plan.
  await expect(page.locator('.pg-plan').first()).toContainText('₹3,000');
  await page.getByLabel(/Add a website/).check({ force: true });
  await expect(page.locator('.pg-plan').first()).toContainText('₹6,000');
  await expect(page.locator('.setupEstimator')).toBeVisible();

  await page.goto('/en/how-it-works');
  await expect(page.locator('.pg-rail-step')).toHaveCount(6);
  await page.getByRole('button', { name: 'Read sample bill' }).click();
  await expect(page.locator('.dm-bill-row.read')).toHaveCount(4);

  await page.goto('/en/overview');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'One book for',
  );
  await expect(page.locator('.pg-chapter')).toHaveCount(6);
});
