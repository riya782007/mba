import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

for (const sales of [false, true]) {
  const name = sales ? 'Sales & distribution' : 'Purchasing';
  test(
    name + ' keyboard line entry does not submit the document',
    async ({ page }) => {
      await signIn(page);
      await page.request.post('http://127.0.0.1:3101/test/erp', {
        headers: { 'x-playwright-fixture': '1' },
      });
      await page.goto('/erp?shop=66666666-6666-4666-8666-666666666666');
      await page.getByRole('button', { name, exact: true }).click();
      const search = page.getByLabel(
        sales ? 'Find item by SKU or name' : 'Add item (SKU, barcode or name)',
        { exact: true },
      );
      await search.fill('TEE');
      const form = search.locator('xpath=ancestor::form');
      await form.evaluate((el) =>
        el.addEventListener(
          'submit',
          (event) => {
            event.preventDefault();
            el.setAttribute('data-submitted', 'yes');
          },
          { capture: true },
        ),
      );
      await expect(
        form.getByRole('button', { name: /TEE101-L-BLACK/ }),
      ).toBeVisible();
      await search.press('ArrowDown');
      await search.press('Enter');
      const qty = form.getByLabel('Quantity', { exact: true });
      const price = form.getByLabel(sales ? 'Discount %' : 'Rate ₹', {
        exact: true,
      });
      await expect(qty).toBeFocused();
      await expect(form.locator('.erpLine b')).toHaveText('TEE101-L-BLACK');
      await qty.fill('4');
      await qty.press('Enter');
      await expect(price).toBeFocused();
      if (!sales) await expect(price).toHaveValue('300');
      await price.fill(sales ? '5' : '310');
      await price.press('Shift+Enter');
      await expect(qty).toBeFocused();
      await qty.press('Enter');
      await price.press('Enter');
      await expect(search).toBeFocused();
      await search.fill('TEE');
      await expect(
        form.getByRole('button', { name: /TEE101-M-BLACK/ }),
      ).toBeVisible();
      await search.press('Enter');
      await expect(qty.nth(1)).toBeFocused();
      await qty.nth(1).press('Alt+ArrowUp');
      await expect(qty.first()).toBeFocused();
      await expect(qty.first()).toHaveValue('4');
      await qty.first().press('Escape');
      await expect(search).toBeFocused();
      await search.press('Enter');
      // Purchases reuse a line. Sales allow another line with its own discount.
      await search.fill('TEE');
      await form.getByRole('button', { name: /TEE101-L-BLACK/ }).click();
      await expect(qty.nth(sales ? 2 : 0)).toBeFocused();
      await expect(qty.first()).toHaveValue('4');
      await expect(qty).toHaveCount(sales ? 3 : 2);
      await expect(form).not.toHaveAttribute('data-submitted', 'yes');
    },
  );
}
