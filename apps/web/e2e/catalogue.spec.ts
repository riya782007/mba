import { randomUUID } from 'node:crypto';

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

import { signIn } from './sign-in';

async function fixture(page: Page) {
  test.setTimeout(150000);
  await signIn(page);
  const org = randomUUID();
  await page.evaluate(async (org) => {
    const post = async (path: string, cmd: unknown) => {
      const csrf =
        document.cookie
          .split('; ')
          .find((c) => c.startsWith('__Host-mba-csrf='))
          ?.split('=')[1] ?? '';
      const response = await fetch('/api/me/' + path + '/' + org, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': csrf,
          'idempotency-key': crypto.randomUUID(),
        },
        body: JSON.stringify(cmd),
      });
      if (!response.ok) throw new Error(await response.text());
      return response.json();
    };
    await post('labels', { action: 'rack', code: 'A1' });
    await post('labels', {
      action: 'save',
      version: 0,
      counter: 'Main',
      input: {
        supplier: 'Sample',
        bill: '11',
        date: '2026-12-10',
        rack: 'A1',
        tax: 0,
        freight: 0,
        lines: ['Pearl drops', 'Gold hoops'].map((name, i) => ({
          sr: String(i + 1),
          name,
          article: 'D0' + i,
          colour: 'Ivory',
          unit: 'piece',
          quantity: 50,
          cost: 5000,
          rate: 10000,
        })),
      },
    });
  }, org);
  await page.goto('/en/catalogue?shop=' + org);
  await page
    .getByText('Pearl drops', { exact: true })
    .first()
    .waitFor({ timeout: 60000 });
}
test('P1 catalogue and editable price settings', async ({ page }) => {
  await fixture(page);
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).first().click();
  for (const section of [
    'Catalogue',
    'Inventory',
    'Movements',
    'Purchases',
    'Price settings',
  ]) {
    await click(section);
    await expect(
      page.getByRole('heading', { name: section, exact: true }).first(),
    ).toBeVisible();
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
  }
  await expect(page.getByText('₹339', { exact: true }).first()).toBeVisible();
  await page.getByLabel('Retail multiplier').fill('2.5');
  await click('Preview changes');
  await click('Confirm changes');
  await page.reload();
  await click('Price settings');
  await expect(page.getByLabel('Retail multiplier')).toHaveValue('2.5');
  await click('Reset to Yogendra defaults');
  await expect(page.getByLabel('Retail multiplier')).toHaveValue('2.2');
});
test('new designs inherit shop pricing, preview a physical count and show a running balance', async ({
  page,
}) => {
  await fixture(page);
  await page.getByRole('button', { name: /New design/ }).click();
  const form = page.locator('form').filter({ hasText: 'Design name' });
  for (const [label, value] of Object.entries({
    'Design name': 'Ruby drops',
    Supplier: 'Demo',
    Article: 'RD',
    SKU: 'RUBY01',
    'Base wholesale (₹)': '150',
  }))
    await form.getByLabel(label, { exact: true }).fill(value);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  const item = page.locator('.tile').filter({ hasText: 'Ruby drops' });
  await expect(item).toContainText('₹339');
  await page.getByRole('button', { name: 'Import stock' }).click();
  await page.getByLabel('Reason').fill('Opening day');
  await page
    .locator('textarea[name="paste"]')
    .fill('sku,rack,pieces\nRUBY01,A1,12');
  await page.getByRole('button', { name: 'Preview changes' }).click();
  await expect(page.getByRole('table')).toContainText('RUBY01');
  await page.getByRole('button', { name: 'Confirm changes' }).click();
  await expect(page.getByRole('status')).toContainText('Saved');
  await page.getByRole('button', { name: 'Catalogue', exact: true }).click();
  await expect(item).toContainText('12 Available');
  await item.click();
  await expect(page.locator('#detail')).toContainText('Design balance · 12');
  await page
    .locator('#detail')
    .getByText('Print labels', { exact: true })
    .first()
    .click();
  await page.locator('#detail input[name=counter]').fill('Desk 2 & West');
  await page
    .locator('#detail')
    .getByRole('button', { name: 'Print labels' })
    .click();
  await expect(page.getByRole('status')).toContainText('Labels are ready');
  await page.getByRole('link', { name: 'Open print queue' }).click();
  await expect(
    page.getByRole('heading', { name: 'Print queue' }),
  ).toBeVisible();
  await expect(page.getByLabel('Counter', { exact: true })).toHaveValue(
    'Desk 2 & West',
  );
  await expect(page.locator('.batch[aria-current=true]')).toContainText(
    'Selected batch',
  );
  await page.reload();
  await expect(page.locator('.batch')).toHaveCount(1);
  await expect(page.locator('.batch[aria-current=true]')).toContainText(
    'Desk 2 & West',
  );
});
