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
  await page.getByLabel('Read bills from photos').check();
  await click('Save shop settings');
  await click('Purchase');
  await expect(page.locator('input[type=file]')).toBeEnabled();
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

test('recover a manual draft, book zero stickers and reprint a quick label without adding stock', async ({
  page,
}) => {
  test.setTimeout(120000);
  await signIn(page);
  await page.goto('/en/labels?shop=' + randomUUID());
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click({ timeout: 60000 });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  await click('Settings');
  await field('Rack code').fill('B2');
  await click('Add rack');
  await click('Purchase');
  await field('Supplier').fill('Demo Workshop');
  await field('Bill number').fill('B-19');
  await field('Bill date').fill('2026-12-10');
  await page
    .getByRole('combobox', { name: 'Rack', exact: true })
    .selectOption('B2');
  await field('Item').fill('Pearl');
  await page
    .getByRole('combobox', { name: 'Unit', exact: true })
    .selectOption('box');
  await field('Quantity').fill('2');
  await field('Cost per unit ₹').fill('120');
  await field('Sell per piece ₹').fill('75.01');
  await field('Stickers').fill('0');
  const save = page.getByRole('button', { name: 'Save purchase & print' });
  await expect(save).toBeDisabled();
  await page.locator('summary').filter({ hasText: 'Paste pack sizes' }).click();
  const sizes = field('Paste pack sizes in bill order');
  await sizes.fill('10,20');
  await click('Apply all');
  await expect(field('Pieces per pack')).toHaveValue('');
  await sizes.fill('10');
  await click('Apply all');
  await expect(field('Pieces per pack')).toHaveValue('10');
  await field('Tax ₹').fill('2.05');
  await field('Freight ₹').fill('1.15');
  await field('Bill total ₹').fill('243.20');
  await field('Expected lines').fill('2');
  await click('Save draft');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await click('Resume draft');
  await expect(field('Expected lines')).toHaveValue('2');
  await expect(save).toBeDisabled();
  await field('Expected lines').fill('1');
  await expect(field('Stickers')).toHaveValue('0');
  await expect(field('Sell per piece ₹')).toHaveValue('75.01');
  await save.click();
  await expect(page.getByText('20 pieces · 0 stickers')).toBeVisible();
  await click('Print queue');
  await expect(page.getByText('No print jobs on this counter.')).toBeVisible();
  await click('Quick label');
  await field('Item').fill('Pearl');
  await field('Sell per piece ₹').fill('75.01');
  await field('Stickers').fill('2');
  await click('Add to queue');
  await click('Stop job');
  await click('Reprint batch');
  await expect(page.locator('.batch h3')).toHaveText([
    'Pearl · 2 Stickers',
    'Pearl · 2 Stickers',
  ]);
  await page.reload();
  await expect(page.locator('aside section p')).toHaveText(['Pearl · B2 20']);
  await expect(page.getByRole('button', { name: 'Resume draft' })).toHaveCount(
    0,
  );
});

test('keyboard review keeps exact suggestions optional and points to unresolved lines', async ({
  page,
}, info) => {
  test.slow();
  await signIn(page);
  await page.goto('/en/labels?shop=' + randomUUID());
  if (info.project.name === 'desktop')
    await page.setViewportSize({ width: 1366, height: 768 });
  const writes: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/me/labels/') && req.method() === 'POST') {
      const action = (req.postDataJSON() as { action: string }).action;
      // `counting` only lists bills waiting at the counter; it writes nothing.
      if (action !== 'view' && action !== 'counting') writes.push(action);
    }
  });
  await page.getByRole('button', { name: /Load sample bill/ }).click();
  await expect(
    page.getByRole('button', { name: 'Save purchase & print' }),
  ).toHaveCount(0);
  const save = page.getByRole('button', { name: 'Check practice bill' });
  await expect(save).toBeEnabled();
  if (info.project.name === 'desktop') await expect(save).toBeInViewport();
  const q = page.getByLabel('Quantity', { exact: true });
  await q.fill('');
  await expect(save).toBeDisabled();
  await page
    .getByRole('button', { name: /From line total.*Quantity 10/ })
    .click();
  await expect(save).toBeEnabled();
  await q.press('Enter');
  await expect(page.locator('#purchase-1-quantity')).toBeFocused();
  await q.fill('7');
  await expect(save).toBeDisabled();
  await page.locator('.row-summary').nth(2).click();
  await page.getByRole('button', { name: /Check rows/ }).click();
  await expect(page.locator('.reviewRow[data-active=true]')).toContainText(
    'Pearl Chandbali Drop',
  );
  await q.fill('10');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText(/Practice complete/)).toBeVisible();
  expect(writes).toEqual([]);
  await page.getByRole('button', { name: 'Exit practice' }).click();
  await expect(
    page.getByRole('button', { name: 'Save purchase & print' }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Sound effects' }).click();
  await expect(
    page.getByRole('button', { name: 'Sound effects' }),
  ).toHaveAttribute('aria-pressed', 'false');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test('choose a barcode sheet, compare a local photo, and scan back an exact test code', async ({
  page,
}, info) => {
  test.slow();
  await signIn(page);
  await page.goto('/en/labels?shop=' + randomUUID());
  if (info.project.name === 'desktop')
    await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const studio = page.locator('.setupWizard');
  const select = page.getByLabel('Sticker preset / roll size');
  await expect(studio.getByRole('button', { name: /Code 128/ })).toBeInViewport(
    { ratio: 0.9 },
  );
  await page.getByRole('button', { name: 'Racks', exact: true }).click();
  await expect(page.getByLabel('Rack code')).toBeFocused();
  await page
    .getByRole('button', { name: 'Size & printer', exact: true })
    .click();
  await expect(select).toBeFocused();
  await studio.getByRole('button', { name: /Code 128/ }).click();
  await select.selectOption('50x25');
  await page.locator('.paper-guide summary').click();
  const limit = page.getByLabel(/Usable width/);
  await limit.fill('४८');
  const saveProfile = studio.getByRole('button', {
    name: 'Save printer & label profile',
  });
  await expect(saveProfile).toBeDisabled();
  await expect(studio.locator('#roll-help + p')).toContainText(
    'Row needs 50 mm',
  );
  await limit.fill('50');
  await expect(saveProfile).toBeEnabled();
  await select.selectOption('die-65');
  await expect(limit).toHaveCount(0);
  await expect(studio).toContainText('37.8 × 21.2 mm');
  await page.getByRole('button', { name: 'Align', exact: true }).click();
  await expect(page.locator('.paper-guide summary')).toBeFocused();
  await page.getByRole('button', { name: 'Preview 1mm ruler' }).click();
  await page
    .locator('.paper-guide')
    .evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.getByLabel(/First label · right/).fill('1');
  await page.getByLabel(/Extra drift at last column/).fill('2');
  await expect(studio).toContainText(
    'Proposed · X -1 · Y 0 mm · Gaps 2 × 0 mm',
  );
  const p = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Print alignment grid' }).click();
  const grid = await p;
  await expect(grid.locator('svg rect[stroke-dasharray]')).toHaveCount(65);
  await grid.close();
  await page.getByRole('button', { name: 'Apply to preview' }).click();
  await expect(studio.locator('.paper-guide')).toContainText('Preview updated');
  await expect(page.getByLabel('X mm', { exact: true })).toHaveValue('-1');
  await page.getByRole('button', { name: 'Reset offsets & gaps' }).click();
  await expect(page.getByLabel('X mm', { exact: true })).toHaveValue('0');
  await page.locator('.paper-guide summary').click();
  await studio.locator('.scan-proof summary').click();
  await page.getByLabel('Scan test sticker').fill('OTHER');
  await expect(studio).toContainText('Mismatch.');
  await page.getByLabel('Scan test sticker').fill('ABC123DEF456');
  await expect(studio).toContainText('Code matches the sample');
  await page.getByLabel('Pieces per test sticker').fill('12');
  await expect(page.getByLabel('Scan test sticker')).toHaveValue('');
  await page.getByLabel('Scan test sticker').fill('BOX:ABC123DEF456:12');
  await expect(studio).toContainText('Code matches the sample');
  await studio.getByRole('button', { name: /EAN-13/ }).click();
  await page.getByLabel('Sample SKU or EAN').fill('8901234567891');
  const save = studio.getByRole('button', {
    name: 'Save printer & label profile',
  });
  await expect(save).toBeDisabled();
  await expect(studio).toContainText('valid check digit');
  await studio.getByRole('button', { name: /Code 128/ }).click();
  await studio.locator('.reference summary').click();
  const img = await page.evaluate(
    () => document.createElement('canvas').toDataURL().split(',')[1] ?? '',
  );
  await page.getByLabel('Sticker photo').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(img, 'base64'),
  });
  await expect(page.getByAltText('Existing sticker')).toHaveAttribute(
    'src',
    /^blob:/,
  );
  await page.getByRole('button', { name: 'Remove photo' }).click();
  await expect(page.getByAltText('Existing sticker')).toHaveCount(0);
  await save.click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(select).toHaveValue('die-65');
  await expect(
    studio.getByRole('button', { name: /Code 128/ }),
  ).toHaveAttribute('aria-pressed', 'true');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test('a box without floor keeps its code, rack labels omit price, and interrupted cartons resume in order', async ({
  page,
}) => {
  test.setTimeout(120000);
  await signIn(page);
  await page.goto('/en/labels?shop=' + randomUUID());
  const click = (name: string) =>
    page
      .getByRole('button', { name, exact: true })
      .first()
      .click({ timeout: 60000 });
  await click('Settings');
  await page.getByLabel('Rack code').fill('F2-R8');
  await page.getByLabel('Box number').fill('3');
  await click('Add rack');
  await click('Make rack label');
  await expect(page.locator('select[name=name]')).toHaveValue('F2-R8-B03');
  await expect(page.locator('input[name=rate]')).toHaveCount(0);
  await click('Add to queue');
  await expect(page.locator('.proof').first()).toContainText('F2-R8-B03');
  await click('Quick label');
  await page.locator('select[name=kind]').selectOption('carton');
  await page.locator('input[name=name]').fill('SILVER');
  await page.locator('input[name=stickers]').fill('5');
  await click('Add to queue');
  const first = page.locator('.batch').first();
  await expect(first.locator('.proof')).toContainText('1/5');
  const tune = page.locator('.queue-tune');
  await tune.locator('summary').click();
  await tune.getByRole('button', { name: 'Right 0.5 mm' }).click();
  await expect(
    tune.getByRole('button', { name: 'Undo adjustments' }),
  ).toBeEnabled();
  await tune.getByRole('button', { name: 'Undo adjustments' }).click();
  await expect(
    tune.getByRole('button', { name: 'Save for this counter' }),
  ).toBeDisabled();
  await tune.locator('summary').click();
  await click('Next cartons');
  await expect(first.locator('.proof')).toContainText('5/5');
  await page.evaluate(() => {
    const append = document.body.appendChild.bind(document.body);
    document.body.appendChild = function <T extends Node>(node: T) {
      const result = append(node);
      if (node instanceof HTMLIFrameElement && node.contentWindow)
        node.contentWindow.print = () => {};
      return result;
    };
  });
  await click('Print test row');
  await expect(first).toContainText('1–3 / 5');
  await expect(
    page.frameLocator('iframe').locator('#printroot .lbl').first(),
  ).toContainText('1/5');
  await click('Stop job');
  const reprint = first.getByRole('button', { name: /Reprint remaining/ });
  await expect(reprint).toBeDisabled();
  const count = first.getByLabel(/Usable stickers/);
  await count.fill('4');
  await expect(reprint).toBeDisabled();
  await count.fill('२');
  await click('Reprint remaining (3)');
  await expect(first.locator('h3')).toHaveText('SILVER · 3 Stickers');
  await expect(first.locator('.proof .lbl')).toHaveText([
    /3\/5/,
    /4\/5/,
    /5\/5/,
  ]);
  await expect(page.locator('body')).toHaveJSProperty(
    'scrollWidth',
    await page.evaluate(() => innerWidth),
  );
});
