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
  await click('Restore default rates');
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

test('AI writes a product page draft that the trader checks and saves', async ({
  page,
}) => {
  await fixture(page);
  const org = new URL(page.url()).searchParams.get('shop') ?? '';
  const asked: { action: string; variant?: string; lang?: string }[] = [];
  await page.route('**/api/me/labels/' + org, async (route) => {
    const body = route.request().postDataJSON() as { action: string };
    if (body.action !== 'write') return route.continue();
    asked.push(body);
    return route.fulfill({
      json: {
        copy: {
          name: 'Ivory Pearl Drop Earrings',
          description: 'Soft ivory pearl drops for weddings and everyday wear.',
          category: 'Earrings',
          subcategory: 'Drops',
          tags: 'pearl, ivory, drops',
        },
      },
    });
  });
  await page.locator('.tile').filter({ hasText: 'Pearl drops' }).click();
  const detail = page.locator('#detail');
  await detail.getByText(/^Edit/).first().click();
  const write = detail.getByRole('button', { name: '✨ Write with AI' });
  // A photo comes first: the writer looks at the piece.
  await expect(write).toBeDisabled();
  const jpeg = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 300;
    c.height = 300;
    const g = c.getContext('2d');
    if (!g) throw new Error();
    g.fillStyle = '#f3ead8';
    g.fillRect(0, 0, 300, 300);
    return c.toDataURL('image/jpeg').split(',')[1] ?? '';
  });
  await detail.locator('input[type=file]').setInputFiles({
    name: 'drops.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(jpeg, 'base64'),
  });
  await expect(detail.getByRole('button', { name: 'View photo' })).toBeVisible({
    timeout: 20000,
  });
  const open = detail
    .locator('details.box')
    .filter({ hasText: 'Edit designs' });
  if ((await open.getAttribute('open')) === null)
    await open.locator('summary').click();
  await expect(write).toBeEnabled();
  await open.locator('input[name=subcategory]').fill('Owner edit');
  const scanner = open.locator('.sticker-codes input:not([type=hidden])');
  await scanner.fill('LEGACY-019430');
  await scanner.press('Enter');
  await write.click();
  await expect(open.locator('input[name=subcategory]')).toHaveValue(
    'Owner edit',
  );
  await expect(detail.getByText(/AI draft below/)).toBeVisible();
  await expect(open.locator('[name=aliases]')).toHaveValue(/LEGACY-019430/);
  expect(asked[0]).toMatchObject({ action: 'write', lang: 'en' });
  const form = open.locator('form');
  await expect(form.locator('input[name=name]')).toHaveValue(
    'Ivory Pearl Drop Earrings',
  );
  await expect(form.locator('input[name=style]')).toHaveValue(
    'Soft ivory pearl drops for weddings and everyday wear.',
  );
  // The trader changes a word before saving; nothing was saved before this.
  await form.locator('input[name=category]').fill('Earrings & Drops');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.locator('.tile').filter({ hasText: 'Ivory Pearl Drop Earrings' }),
  ).toBeVisible({ timeout: 20000 });
});

test('records a purchase like the paper bill, with totals that follow every keystroke', async ({
  page,
}, info) => {
  await fixture(page);
  await page
    .getByRole('button', { name: 'Purchases', exact: true })
    .first()
    .click();
  const form = page.locator('form.pur-form');
  await expect(form).toBeVisible();
  await form.getByLabel('Supplier', { exact: true }).fill('Best Art Jewellery');
  await form.getByLabel('Bill number', { exact: true }).fill('BA-77');
  await form.getByLabel('Invoice date', { exact: true }).fill('2027-01-01');
  // A scanner sends Enter: it searches, and picks the only match, without posting.
  const search = form.getByLabel('Name, SKU or alias · 1');
  await search.fill('Pearl drops');
  await search.press('Enter');
  await expect(form.getByLabel('SKU · 1')).not.toHaveValue('', {
    timeout: 15000,
  });
  await form.getByLabel('Packs · 1').fill('3');
  await form.getByLabel('Cost per pack (₹) · 1').fill('120');
  await expect(form.locator('.pur-total').first()).toContainText('₹360');
  await form.getByRole('button', { name: '+ Add line' }).click();
  await expect(form.locator('.pur-line')).toHaveCount(2);
  await form.getByRole('button', { name: 'Remove line 2' }).click();
  await expect(form.locator('.pur-line')).toHaveCount(1);
  await form.getByLabel('Input GST (₹)', { exact: true }).fill('18');
  const summary = form.locator('.pur-summary');
  await expect(summary).toContainText('₹360');
  await expect(summary).toContainText('₹378');
  await page.screenshot({
    path: info.outputPath('purchase.png'),
    fullPage: true,
  });
  await form.locator('.pur-summary input[type=checkbox]').check();
  await form.locator('.pur-summary button.primary').click();
  await expect(
    page.locator('.pur-doc').filter({ hasText: 'Best Art Jewellery' }),
  ).toContainText('BA-77', { timeout: 20000 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
