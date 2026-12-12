import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';
test('review a synthetic photo, approve once and print only the test row', async ({
  page,
}) => {
  test.setTimeout(120000);
  await signIn(page);
  await page.goto('/en/labels?shop=' + randomUUID());
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click({ timeout: 60000 });
  await click('Settings');
  await page.getByLabel('Rack code').fill('A1');
  await click('Add rack');
  await page.getByLabel('Allow external bill reading').check();
  await click('Save shop settings');
  await click('Purchase');
  const img = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 500;
    const c = canvas.getContext('2d');
    if (!c) throw new Error();
    c.fillStyle = 'white';
    c.fillRect(0, 0, 800, 500);
    c.fillStyle = 'black';
    c.font = '24px sans-serif';
    c.fillText('Silver Studio    INV-018    10 Dec 2026', 50, 55);
    c.fillText(
      '01   Pearl drops   PD-24   13 x 414   12 pcs/pack   5382',
      50,
      145,
    );
    c.fillText('Total   INR 5382       Selling price   115', 50, 215);
    return canvas.toDataURL('image/jpeg').split(',')[1] ?? '';
  });
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetic.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(img, 'base64'),
  });
  await click('Read bill photo');
  await expect(page.getByLabel('Supplier', { exact: true })).toHaveValue(
    'Silver Studio',
  );
  await page.getByLabel('Quantity', { exact: true }).fill('12');
  await expect(page.getByText('Check the bill totals')).toBeVisible();
  await page.getByLabel('Quantity', { exact: true }).fill('13');
  await page
    .getByRole('combobox', { name: 'Rack', exact: true })
    .selectOption('A1');
  await click('Save purchase & print');
  await expect(page.getByText('156 pieces · 13 stickers')).toBeVisible();
  await expect(page.locator('.batch h3')).toHaveText([
    'Pearl drops · 13 Stickers',
  ]);
  await page.evaluate(() => {
    const orig = document.createElement.bind(document);
    document.createElement = (
      ...args: Parameters<typeof document.createElement>
    ) => {
      const node = orig(...args);
      if (node instanceof HTMLIFrameElement) {
        const append = document.body.appendChild.bind(document.body);
        document.body.appendChild = function <T extends Node>(child: T) {
          const n = append(child);
          if (n instanceof HTMLIFrameElement && n.contentWindow)
            n.contentWindow.print = () => {};
          return n;
        };
      }
      return node;
    };
  });
  await click('Print test row');
  await expect(page.getByText('1–3 / 13')).toBeVisible();
  await expect(
    page.frameLocator('iframe').locator('#printroot .lbl'),
  ).toHaveCount(3);
  await click('Confirm printed');
  await click('Purchase');
  await click('Save purchase & print');
  await expect(
    page.getByText('This bill has already been saved.'),
  ).toBeVisible();
  // Fetch stock again after the rejection, independently of the original receipt.
  await page.reload();
  await expect(
    page.locator('aside section p').filter({ hasText: 'Pearl drops' }),
  ).toHaveText(['Pearl drops · A1 156']);
  await click('Print queue');
  await expect(page.locator('.batch h3')).toHaveText([
    'Pearl drops · 13 Stickers',
  ]);
  await expect(page.locator('.batch')).toContainText('3 / 13');
  await expect(page.locator('body')).toHaveJSProperty(
    'scrollWidth',
    await page.evaluate(() => innerWidth),
  );
});
