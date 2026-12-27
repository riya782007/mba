import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

const shop = '66666666-6666-4666-8666-666666666666';
test('Shop connections compares on demand and sends the trader to the existing forms', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  let checks = 0;
  page.on('request', (r) => {
    if (
      r.method() === 'POST' &&
      r.url().includes('/api/me/erp/') &&
      r.postDataJSON().action === 'shopLinks'
    )
      checks++;
  });
  await page.goto('/en/erp?shop=' + shop + '&tab=dashboard');
  const card = page.locator('details.erpLinks');
  const summary = card.locator(':scope > summary');
  await expect(summary).toBeVisible();
  expect(checks).toBe(0);
  await summary.click();
  await expect(card.getByText(/17 linked/)).toBeVisible();
  expect(checks).toBe(1);
  await card.getByText('Compare items (1)').click();
  await expect(card.getByText('SHOP-22 / ERP-22')).toBeVisible();
  await expect(card.getByText('12 · ₹725.50')).toBeVisible();
  await card.getByText('Recent bill and receipt pairs').click();
  await expect(card.getByText('GR/00001')).toBeVisible();
  expect(checks).toBe(1);
  for (const [name, path] of [
    ['Open purchase reader', 'labels'],
    ['Open Catalogue', 'catalogue'],
    ['Open Billing', 'billing'],
    ['Open Website', 'website'],
  ]) {
    await expect(card.getByRole('link', { name })).toHaveAttribute(
      'href',
      '/en/' + path + '?shop=' + shop,
    );
  }
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await card.screenshot({
    path: info.outputPath('review.png'),
    scale: 'css',
    style: '.erpTop {position:static !important}',
  });
  const axe = await new AxeBuilder({ page })
    .include('.erpLinks')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axe.violations).toEqual([]);
  await card.getByRole('button', { name: 'Check again' }).click();
  await expect.poll(() => checks).toBe(2);
  await card.getByRole('button', { name: 'Review shop items' }).click();
  await expect(page.locator('#erp-catalogue-title')).toBeFocused();
  await expect(page.locator('#erp-catalogue-title')).toBeInViewport();
  await page.goBack();
  await summary.click();
  await card.getByRole('button', { name: 'Review sales posting' }).click();
  await expect(page.locator('#erp-channel-title')).toBeFocused();
  await expect(page.locator('#erp-channel-title')).toBeInViewport();
  await page.goto('/hi/erp?shop=' + shop + '&tab=dashboard');
  await summary.click();
  await expect(card.getByRole('link', { name: 'बिलिंग खोलें' })).toHaveAttribute(
    'href',
    '/hi/billing?shop=' + shop,
  );
});
