import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

const items = [
  ['1040', 9, 665],
  ['1069', 30, 945],
  ['1082', 20, 930],
  ['1121', 28, 625],
  ['1185', 8, 405],
  ['1186', 6, 850],
] as const;
const lines = items.map(([article, quantity, cost], i) => ({
  sr: String(i + 1),
  article,
  quantity,
  cost,
  amount: quantity * cost,
  unit: 'piece',
}));
test('review a coded bill in one worksheet and book only once', async ({
  page,
}, info) => {
  test.setTimeout(120000);
  await signIn(page);
  const shop = randomUUID();
  let reads = 0,
    printerWrites = 0,
    saves = 0;
  await page.route('**/api/me/labels/' + shop, async (route) => {
    const request = route.request().postDataJSON() as { action: string };
    if (request.action === 'upload')
      return route.fulfill({
        status: 503,
        json: { code: 'STORAGE_UNAVAILABLE' },
      });
    if (request.action === 'read') {
      reads++;
      return route.fulfill({
        json: {
          lines,
          bill: 'T-01',
          date: '2026-12-31',
          lineCount: 6,
          total: 78775,
        },
      });
    }
    if (request.action === 'save') saves++;
    if (request.action === 'printer') printerWrites++;
    if (request.action === 'view') {
      // This shop's website has both channels on (the API test covers the real check).
      const res = await route.fetch();
      const json = await res.json();
      return route.fulfill({
        response: res,
        json: {
          ...json,
          online: { ready: true, retail: true, trade: true, auto: false },
        },
      });
    }
    return route.continue();
  });
  const published: {
    products: string[];
    retail: boolean;
    trade: boolean;
    keep?: boolean;
  }[] = [];
  await page.route('**/api/me/website/' + shop, async (route) => {
    published.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        ok: true,
        listing: {
          preview: true,
          retail: {
            ready: 6,
            missingPrice: 0,
            hiddenOrEmpty: 0,
            missingPhoto: 5,
          },
          trade: {
            ready: 2,
            missingPrice: 4,
            hiddenOrEmpty: 0,
            missingPhoto: 1,
          },
        },
      },
    });
  });
  await page.goto('/en/labels?shop=' + shop + '&tab=settings');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const input = (name: string) => page.getByLabel(name, { exact: true });
  await input('Rack code').fill('A1', { timeout: 40000 });
  page.setDefaultTimeout(8000);
  await button('Add rack').click();
  await input('Read bills from photos').check();
  await button('Save shop settings').click();
  await button('Purchase').click();
  const img = await page.evaluate((rows) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1050;
    canvas.height = 1120;
    const c = canvas.getContext('2d');
    if (!c) throw new Error();
    c.fillStyle = '#d0c6b9';
    c.fillRect(0, 0, 1050, 1120);
    c.fillStyle = '#fffdf8';
    c.fillRect(105, 60, 840, 1000);
    c.fillStyle = '#233753';
    c.font = 'bold 46px sans-serif';
    c.fillText('Sample supplier', 147, 151);
    c.font = '32px monospace';
    c.fillText('T-01          31 Dec 2026', 147, 214);
    c.fillText('Art.     Qty     Rate     Amount', 147, 315);
    const price = (n: number) => (n / 100).toFixed(2);
    rows.forEach((line, i) => {
      c.fillStyle = '#b7b5ae';
      c.fillRect(147, 343 + i * 85, 742, 2);
      c.fillStyle = '#233753';
      c.font = '35px monospace';
      c.fillText(line.article, 147, 400 + i * 85);
      c.fillText(String(line.quantity), 338, 400 + i * 85);
      c.fillText(price(line.cost), 481, 400 + i * 85);
      c.fillText(price(line.amount), 684, 400 + i * 85);
    });
    c.font = 'bold 40px sans-serif';
    c.fillText('Total                    787.75', 147, 957);
    return canvas.toDataURL().split(',')[1] ?? '';
  }, lines);
  await page.locator('input[type=file]').setInputFiles({
    name: 'coded.png',
    mimeType: 'image/png',
    buffer: Buffer.from(img, 'base64'),
  });
  await button('Crop photo').click();
  await input('Left').press('ArrowRight');
  await button('Use photo').click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await input('Expected lines').fill('6');
  await input('Supplier').fill('Sample supplier');
  await button('Read bill photo').click();
  const second = input('Article · 2');
  await expect(second).toHaveValue('1069');
  await expect(input('Supplier')).toHaveValue('Sample supplier');
  await expect(input('Line total ₹ · 2')).toHaveValue('283.50');
  await page
    .getByRole('combobox', { name: 'Rack', exact: true })
    .selectOption('A1');
  const save = button('Save purchase & print');
  await expect(save).toBeDisabled();
  await input('Quantity · 2').fill('31');
  await expect(page.getByText(/292.95 ≠ ₹283.50/)).toBeVisible();
  await input('Quantity · 2').fill('30');
  await button('Use article codes').click();
  await input('Markup on cost %').fill('50');
  await expect(input('Sell per piece ₹ · 2')).toHaveAttribute(
    'placeholder',
    '14.20',
  );
  await expect(save).toBeDisabled();
  await button('Apply').click();
  await expect(input('Item · 2')).toHaveValue('1069');
  await button('Undo').click();
  await expect(input('Item · 2')).toHaveValue('');
  await input('Common item name').fill('Stud');
  await input('Markup on cost %').fill('50');
  await button('Apply').click();
  await expect(input('Sell per piece ₹ · 2')).toHaveValue('14.20');
  await expect(save).toBeEnabled();
  // Bill costing: this supplier writes rates to be doubled. It works from the
  // printed rate, keeps typed selling prices, and puts the bill back exactly.
  await page.locator('summary', { hasText: 'Bill costing' }).click();
  await input('Multiply ×').fill('-2');
  await expect(button('Apply to 6')).toBeDisabled();
  await input('Multiply ×').fill('2');
  await expect(page.getByText(/printed ₹6\.65 × 2 = ₹13\.30/)).toBeVisible();
  await button('Apply to 6').click();
  await expect(input('Cost per unit ₹ · 2')).toHaveValue('18.90');
  await expect(input('Line total ₹ · 2')).toHaveValue('567.00');
  await expect(
    page.getByText(/Selling prices typed earlier stay/),
  ).toBeVisible();
  await expect(input('Sell per piece ₹ · 2')).toHaveValue('14.20');
  await button('Apply to 6').click();
  await expect(input('Cost per unit ₹ · 2')).toHaveValue('18.90');
  await expect(save).toBeDisabled();
  await input('Bill total ₹').fill('1575.50');
  await expect(save).toBeEnabled();
  await button("Put the bill's costs back").click();
  await input('Bill total ₹').fill('787.75');
  await expect(input('Cost per unit ₹ · 2')).toHaveValue('9.45');
  await expect(input('Line total ₹ · 2')).toHaveValue('283.50');
  await button('Save for this supplier').click();
  await expect(page.getByText(/Saved for Sample supplier/)).toBeVisible();
  await expect(input('Multiply ×')).toHaveValue('2');
  await expect(input('Cost per unit ₹ · 2')).toHaveValue('9.45');
  await expect(save).toBeEnabled();
  await page
    .locator('.sheet-switch')
    .evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 65));
  await page.screenshot({ path: info.outputPath('grid.png'), scale: 'css' });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await button('All columns').click();
  await input('Colour · 1').fill('Red');
  await input('Colour · 1').press('Enter');
  await expect(input('Colour · 2')).toBeFocused();
  await input('Colour · 2').press('Control+d');
  await expect(input('Colour · 2')).toHaveValue('Red');
  await input('Row numbers').fill('1–3, 5');
  await button('Select').click();
  await expect(input('Select row 5')).toBeChecked();
  await expect(input('Select row 4')).not.toBeChecked();
  await page
    .locator('.sheet-switch')
    .evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 65));
  await page.screenshot({ path: info.outputPath('wide.png'), scale: 'css' });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await button('Show photo').click();
  await input('Stickers · 6').fill('0');
  await input('Pieces per pack · 2').fill('6');
  await expect(page.locator('.sheet-foot')).toContainText(
    '101 Pieces · 70 Stickers',
    { ignoreCase: true },
  );
  const preview = page.getByRole('button', { name: /^Sticker preview/ });
  await preview.click();
  await page.getByRole('combobox', { name: 'Preview row' }).selectOption('1');
  const proof = page.locator('.purchase-proof');
  await expect(proof.locator(':scope > .proof .lbl > svg')).toHaveCount(1);
  await expect(proof.locator(':scope > .proof b')).toHaveText(/6 pieces/i);
  await proof.getByRole('button', { name: 'Colour', exact: true }).click();
  await expect(
    proof.getByRole('button', { name: 'Save fields for Main' }),
  ).toBeEnabled();
  await proof.getByRole('button', { name: 'Discard preview' }).click();
  await proof.getByText(/Adjust alignment/).click();
  await proof.getByRole('button', { name: 'Left 0.5 mm', exact: true }).click();
  await expect(proof.getByText('X 2 mm', { exact: true })).toBeVisible();
  await expect(proof.locator('.lbl')).toHaveCount(1);
  await page
    .locator('.sheet-switch')
    .evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 65));
  await page.screenshot({ path: info.outputPath('proof.png'), scale: 'css' });
  await proof.getByRole('button', { name: 'Undo adjustments' }).click();
  await preview.click();
  // A photo of row 2's piece goes to its catalogue item when the bill saves.
  const jpeg = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 240;
    const g = c.getContext('2d');
    if (!g) throw new Error();
    g.fillStyle = '#c9a227';
    g.fillRect(0, 0, 320, 240);
    return c.toDataURL('image/jpeg').split(',')[1] ?? '';
  });
  await page.getByLabel('Photo for row 2', { exact: true }).setInputFiles({
    name: 'piece.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(jpeg, 'base64'),
  });
  await expect(page.locator('.sheet-photo img')).toHaveCount(1);
  await expect(
    page.getByText(/1 photo goes to the catalogue when you save the bill/),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(saves).toBe(0);
  expect(printerWrites).toBe(0);
  expect(reads).toBe(1);
  const online = page.locator('.list-online');
  await online.getByLabel('Shop website').check();
  await online.getByLabel('Trade portal').check();
  await save.click();
  await expect(
    page.getByText(
      /Bill saved\. 1 photo added to the catalogue\. Website preview .*Shop website · 6\/6 ready .*Trade portal · 2\/6 ready · 4 need trade prices/,
    ),
  ).toBeVisible({ timeout: 20000 });
  await page.screenshot({ path: info.outputPath('listing.png'), scale: 'css' });
  expect(saves).toBe(1);
  expect(published).toHaveLength(1);
  expect(published[0]).toMatchObject({ retail: true, trade: true, keep: true });
  expect(new Set(published[0]?.products).size).toBe(
    published[0]?.products.length,
  );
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
            n.contentWindow.print = () => {
              const w = window as unknown as { printed?: number[] };
              (w.printed ??= []).push(
                n.contentDocument?.querySelectorAll('.lbl').length ?? -1,
              );
            };
          return n;
        };
      }
      return node;
    };
  });

  await button('Print test row').click();
  await button('Confirm printed').click();
  const picker = page.getByRole('combobox', {
    name: 'Reprint from saved bill',
  });
  for (let i = 0; i < 3; i++) {
    await expect(picker.or(button('Print next batch'))).toBeVisible();
    if (await picker.isVisible()) break;
    await button('Print next batch').click();
    await button('Confirm printed').click();
  }
  await picker.selectOption('1');
  await button('Reprint row (5)').click();
  await expect(page.locator('.batch h3').first()).toHaveText(
    'Stud · 5 Stickers',
  );
  // Two tags per piece: each sticker prints twice in a row; counts stay 5.
  await button('2 · inside + outside').click();
  await expect(page.locator('.batch h3').first()).toHaveText(
    'Stud · 5 Stickers × 2 = 10 labels',
  );
  const before = await page.evaluate(
    () => (window as unknown as { printed?: number[] }).printed?.length ?? 0,
  );
  await page
    .locator('.batch')
    .first()
    .getByRole('button', { name: /^Print/ })
    .first()
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { printed?: number[] }).printed ?? [],
      ),
    )
    .toHaveLength(before + 1);
  const printed = await page.evaluate(
    () => (window as unknown as { printed?: number[] }).printed ?? [],
  );
  expect(printed.at(-1)).toBe(10);
  await expect(page.locator('.batch p').first()).toContainText('/ 5');
  await expect(button('Confirm printed')).toBeEnabled();
  await expect(button('1')).toBeDisabled();
  await expect(page.locator('.batch h3').last()).toHaveText(
    'Stud · 70 Stickers',
  );
  await button('Stop job').click();
  const stopped = page.locator('.batch').first();
  const complete = stopped.getByLabel(/Complete sets of 2/);
  await complete.fill('२');
  await page.screenshot({ path: info.outputPath('twotags.png'), scale: 'css' });
  await stopped.getByRole('button', { name: 'Reprint remaining (3)' }).click();
  await expect(page.locator('.batch h3').first()).toHaveText(
    'Stud · 3 Stickers × 2 = 6 labels',
  );
  await button('1').click();
  expect(saves).toBe(1);
});

test('Hindi manual entry and design splitting never need the photo reader', async ({
  page,
}, info) => {
  test.setTimeout(90000);
  await signIn(page);
  const shop = randomUUID();
  const actions: string[] = [];
  await page.route('**/api/me/labels/' + shop, async (route) => {
    const { action } = route.request().postDataJSON() as { action: string };
    actions.push(action);
    if (['read', 'upload', 'save', 'claim'].includes(action))
      return route.abort();
    await route.continue();
  });
  await page.goto('/hi/labels?shop=' + shop);
  await page
    .getByRole('button', { name: 'तालिका', exact: true })
    .click({ timeout: 45000 });
  page.setDefaultTimeout(8000);
  await page.getByText('जल्दी भरें', { exact: true }).click();
  const quick = page.getByLabel('बिल की पंक्ति लिखें');
  await quick.fill('टीका 019430 ४ × १२ ५३');
  await expect(page.locator('.sheet-edit [role=status]')).toContainText(
    '48 × ₹53 = ₹2544.00',
  );
  await quick.press('Enter');
  await quick.fill('019431 १२ ५१');
  await quick.press('Enter');
  await expect(page.locator('#purchase-1-name')).toHaveValue('टीका');
  await expect(page.locator('#purchase-0-pack')).toHaveValue('12');
  await page.getByText('जल्दी भरें', { exact: true }).click();
  await page.locator('.sheet-no input').first().check();
  await page.getByText('एक साथ बदलें', { exact: true }).click();
  await page.locator('.sheet-edit select').first().selectOption('split');
  await page.getByLabel('नया मान').fill('4');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'लागू करें 1', exact: true }).click();
  await expect(page.locator('.sheet-entry')).toHaveCount(5);
  await expect(page.locator('#purchase-3-article')).toHaveValue('019430-4');
  await expect(page.locator('.sheet-foot')).toContainText('₹3156.00');
  await page.getByRole('button', { name: 'वापस', exact: true }).click();
  await expect(page.locator('.sheet-entry')).toHaveCount(2);
  await page.getByText('एक साथ बदलें', { exact: true }).click();
  await page.getByText('पंक्तियाँ पेस्ट करें', { exact: true }).click();
  await page.getByLabel('Excel से पेस्ट करें').fill('सेट\t0005\t६\t१०\t६०');
  await page.locator('.sheet-edit select').last().selectOption('piece');
  await page.getByRole('button', { name: 'जोड़ें 1', exact: true }).click();
  await page.getByText('पंक्तियाँ पेस्ट करें', { exact: true }).click();
  await expect(page.locator('#purchase-2-article')).toHaveValue('0005');
  await expect(page.locator('.sheet-foot')).toContainText('₹3216.00');
  // Yogendra: the bill says 6, the goods came as 2 green and 4 maroon.
  for (const box of await page.locator('.sheet-no input').all())
    await box.uncheck();
  await page.locator('.sheet-no input').nth(2).check();
  if (!(await page.locator('.sheet-edit select').first().isVisible()))
    await page.getByText('एक साथ बदलें', { exact: true }).click();
  await page.locator('.sheet-edit select').first().selectOption('colours');
  const colours = page.getByLabel('नया मान');
  await colours.fill('हरा २, मैरून ३');
  await expect(page.locator('.colour-wait')).toContainText('= 5 / 6');
  await page.getByRole('button', { name: 'लागू करें 1', exact: true }).click();
  await expect(page.getByText(/रंगों का जोड़ 5 है, बिल की पंक्ति में 6/)).toBeVisible();
  await colours.fill('हरा २, मैरून ४');
  await expect(page.locator('.colour-ok')).toContainText(
    'green 2 · maroon 4 = 6 / 6 ✓',
  );
  await page.getByRole('button', { name: 'लागू करें 1', exact: true }).click();
  await expect(page.locator('.sheet-entry')).toHaveCount(4);
  await expect(page.locator('#purchase-2-quantity')).toHaveValue('2');
  await expect(page.locator('#purchase-3-quantity')).toHaveValue('4');
  await expect(page.locator('#purchase-3-article')).toHaveValue('0005');
  // The bill total does not change.
  await expect(page.locator('.sheet-foot')).toContainText('₹3216.00');
  await page
    .locator('.sheet-switch')
    .evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 65));
  await page.screenshot({ path: info.outputPath('hindi.png'), scale: 'css' });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(
    actions.filter((x) => ['read', 'upload', 'save', 'claim'].includes(x)),
  ).toEqual([]);
});

/** A small real PDF with `pages` pages, each with a dark bar to draw. */
function samplePdf(pages: number) {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pages} >>`,
  ];
  for (let i = 0; i < pages; i++) {
    const content = `0.1 0.2 0.3 rg ${60 + i * 40} 600 360 70 re f`;
    objs.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${4 + i * 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
  }
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out +=
    `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') +
    `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

test('reads a two-page PDF bill and joins its pages in order', async ({
  page,
}, info) => {
  test.setTimeout(120000);
  await signIn(page);
  const shop = randomUUID();
  const pageLines = [
    [
      { sr: '1', article: 'K1', quantity: 2, cost: 5000, amount: 10000 },
      { sr: '2', article: 'K2', quantity: 3, cost: 4000, amount: 12000 },
    ],
    [
      // The second page repeats the last line of the first.
      { sr: '2', article: 'K2', quantity: 3, cost: 4000, amount: 12000 },
      { sr: '3', article: 'K3', quantity: 1, cost: 9000, amount: 9000 },
    ],
  ];
  const reads: { id?: string; data?: string }[] = [];
  await page.route('**/api/me/labels/' + shop, async (route) => {
    const request = route.request().postDataJSON() as {
      action: string;
      id?: string;
      data?: string;
    };
    if (request.action === 'upload')
      return route.fulfill({
        status: 503,
        json: { code: 'STORAGE_UNAVAILABLE' },
      });
    if (request.action === 'read') {
      const n = reads.push(request);
      return route.fulfill({
        json: {
          lineCount: 2,
          lines: (pageLines[n - 1] ?? []).map((l) => ({ ...l, unit: 'piece' })),
          ...(n === 1
            ? { supplier: 'Sharma Arts', bill: 'P-7', date: '2026-12-30' }
            : { total: 31000 }),
        },
      });
    }
    return route.continue();
  });
  await page.goto('/en/labels?shop=' + shop + '&tab=settings');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const input = (name: string) => page.getByLabel(name, { exact: true });
  await input('Rack code').fill('A1', { timeout: 40000 });
  page.setDefaultTimeout(10000);
  await button('Add rack').click();
  await input('Read bills from photos').check();
  await button('Save shop settings').click();
  await button('Purchase').click();
  await page.locator('label.upload input[type=file]').setInputFiles({
    name: 'long.pdf',
    mimeType: 'application/pdf',
    buffer: samplePdf(9),
  });
  await expect(page.getByText(/Choose up to 8 pages/)).toBeVisible({
    timeout: 30000,
  });
  expect(reads).toHaveLength(0);
  await page.locator('label.upload input[type=file]').setInputFiles({
    name: 'bill.pdf',
    mimeType: 'application/pdf',
    buffer: samplePdf(2),
  });
  await expect(page.getByText(/2 pages ready/)).toBeVisible({ timeout: 30000 });
  await expect(page.locator('.bill-pages li')).toHaveCount(2);
  await button('View page 2').click();
  await expect(page.locator('dialog.photo-viewer[open] img')).toHaveAttribute(
    'src',
    (await page
      .locator('.bill-pages li')
      .last()
      .locator('img')
      .getAttribute('src')) ?? '',
  );
  await page
    .locator('dialog.photo-viewer[open]')
    .getByRole('button', { name: 'Close' })
    .click();
  await input('Expected lines').fill('3');
  await button('Read bill photo').click();
  await expect(input('Article · 3')).toHaveValue('K3', { timeout: 30000 });
  expect(reads).toHaveLength(2);
  // Both pages were sent as pictures; only page 1 could have been stored.
  expect(reads.every((r) => (r.data ?? '').length > 1000)).toBe(true);
  await expect(input('Supplier')).toHaveValue('Sharma Arts');
  await expect(input('Bill number')).toHaveValue('P-7');
  await expect(page.locator('.sheet-entry')).toHaveCount(3);
  await expect(input('Expected lines')).toHaveValue('3');
  await page.screenshot({ path: info.outputPath('pages.png'), scale: 'css' });
});

test('our codes: supplier code + item code + number, editable and undoable', async ({
  page,
}) => {
  test.setTimeout(90000);
  await signIn(page);
  const shop = randomUUID();
  await page.goto('/en/labels?shop=' + shop + '&tab=settings');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const input = (name: string) => page.getByLabel(name, { exact: true });
  await input('Rack code').fill('A1', { timeout: 40000 });
  page.setDefaultTimeout(10000);
  await button('Add rack').click();
  await button('Purchase').click();
  await input('Supplier').fill('Best Art Jewellery');
  await page.getByRole('button', { name: 'Worksheet', exact: true }).click();
  await page.getByText('Edit in bulk', { exact: true }).click();
  await page.getByText('Paste lines', { exact: true }).click();
  await page
    .getByLabel('Paste from Excel')
    .fill(
      'Kundan Necklace\t1000\t6\t100\t600\nEthnic Earrings\t77\t4\t50\t200',
    );
  await page.locator('.sheet-edit select').last().selectOption('piece');
  await page.getByRole('button', { name: 'Append 2', exact: true }).click();
  await expect(page.locator('#purchase-1-article')).toHaveValue('77');
  const box = page.locator('details.own-codes');
  await box.locator('summary').click();
  await expect(box.getByLabel('Supplier code', { exact: true })).toHaveValue(
    'BA',
  );
  await box.getByLabel('Supplier code', { exact: true }).fill('BS');
  await expect(box.getByLabel('Item code for Kundan Necklace')).toHaveValue(
    'KN',
  );
  await expect(box.getByLabel('Item code for Ethnic Earrings')).toHaveValue(
    'EE',
  );
  await expect(box.getByText('BSKN001', { exact: true })).toBeVisible();
  await box.getByRole('button', { name: 'Fill our codes' }).click();
  await expect(page.locator('#purchase-0-article')).toHaveValue('BSKN001');
  await expect(page.locator('#purchase-1-article')).toHaveValue('BSEE001');
  await expect(box.getByText('2 rows now carry your codes.')).toBeVisible();
  // The bill total is untouched; the supplier's numbers come back on request.
  await expect(page.locator('.sheet-foot')).toContainText('₹800.00');
  await box
    .getByRole('button', { name: "Put the supplier's numbers back" })
    .click();
  await expect(page.locator('#purchase-0-article')).toHaveValue('1000');
  await expect(page.locator('#purchase-1-article')).toHaveValue('77');
});

test('owner sends a priced bill to the counter and can take it back unchanged', async ({
  page,
}) => {
  test.setTimeout(90000);
  await signIn(page);
  const shop = randomUUID();
  await page.goto('/en/labels?shop=' + shop + '&tab=settings');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const input = (name: string) => page.getByLabel(name, { exact: true });
  await input('Rack code').fill('A1', { timeout: 40000 });
  page.setDefaultTimeout(10000);
  await button('Add rack').click();
  await button('Purchase').click();
  await input('Supplier').fill('Best Art Jewellery');
  await button('Worksheet').click();
  await page.getByText('Edit in bulk', { exact: true }).click();
  await page.getByText('Paste lines', { exact: true }).click();
  await page
    .getByLabel('Paste from Excel')
    .fill(
      'Kundan Necklace\t1000\t6\t100\t600\nEthnic Earrings\t77\t4\t50\t200',
    );
  await page.locator('.sheet-edit select').last().selectOption('piece');
  await button('Append 2').click();
  await input('Sell per piece ₹ · 1').fill('150');
  await input('Sell per piece ₹ · 2').fill('90');
  await input('Bill number').fill('BA-9');
  await input('Bill date').fill('2027-01-01');
  await page
    .getByRole('combobox', { name: 'Rack', exact: true })
    .selectOption('A1');
  await input('Bill total ₹').fill('800');
  const send = button('Send to counter for counting');
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByText(/Sent to .* Bills to count/)).toBeVisible();
  // The worksheet is cleared and the bill waits at the counter.
  const waiting = page.getByRole('region', { name: 'Bills to count' });
  await expect(waiting).toContainText('Waiting at the counter');
  await expect(waiting).toContainText('Kundan Necklace');
  await expect(waiting).toContainText('10 pieces');
  await expect(waiting).not.toContainText('Best Art');
  await expect(waiting).not.toContainText('₹');
  await expect(input('Supplier')).toHaveValue('');
  await waiting.getByRole('button', { name: 'Take back to edit' }).click();
  await expect(input('Supplier')).toHaveValue('Best Art Jewellery');
  await expect(page.locator('#purchase-0-article')).toHaveValue('1000');
  await expect(page.locator('#purchase-1-name')).toHaveValue('Ethnic Earrings');
  await expect(waiting).toHaveCount(0);
});

test('counter staff split colours on a bill without seeing supplier or prices', async ({
  page,
}) => {
  test.setTimeout(90000);
  await signIn(page);
  const shop = randomUUID();
  const sent: Record<string, unknown>[] = [];
  // Act as staff who may only print: the server decides this in real use.
  await page.route('**/api/me/labels/' + shop, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (body.action === 'counting')
      return route.fulfill({
        json: {
          bills: [
            {
              id: randomUUID(),
              at: new Date().toISOString(),
              lines: [
                {
                  line: 0,
                  name: 'Kundan Necklace',
                  article: 'BSKN001',
                  colour: '',
                  quantity: 6,
                  unit: 'piece',
                },
                {
                  line: 1,
                  name: 'Ethnic Earrings',
                  article: 'BSEE001',
                  colour: 'red',
                  quantity: 2,
                  unit: 'piece',
                },
              ],
            },
          ],
        },
      });
    if (body.action === 'counted') {
      sent.push(body);
      return route.fulfill({ json: { pieces: 8, stickers: 8 } });
    }
    const response = await route.fetch();
    const json = (await response.json()) as Record<string, unknown>;
    if (body.action === 'view')
      json.can = {
        owner: false,
        read: false,
        save: false,
        print: true,
        design: false,
      };
    return route.fulfill({ response, json });
  });
  await page.goto('/en/labels?shop=' + shop + '&tab=queue');
  const bills = page.getByRole('region', { name: 'Bills to count' });
  await expect(bills).toContainText('Kundan Necklace', { timeout: 40000 });
  page.setDefaultTimeout(10000);
  await expect(bills).toContainText('8 pieces');
  await expect(bills).not.toContainText('₹');
  const done = bills.getByRole('button', { name: 'Counted – save & print' });
  const necklace = bills.getByLabel('Colours for Kundan Necklace');
  await necklace.fill('green 2, maroon 3');
  await expect(bills).toContainText('green 2 · maroon 3 = 5 / 6');
  await expect(done).toBeDisabled();
  await necklace.fill('2 green 4 rani pink');
  await expect(bills).toContainText('= 6 / 6 ✓');
  await expect(done).toBeEnabled();
  await done.click();
  await expect(page.getByText(/8 pieces/).last()).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    action: 'counted',
    splits: [
      {
        line: 0,
        colours: [
          { colour: 'green', quantity: 2 },
          { colour: 'rani pink', quantity: 4 },
        ],
      },
    ],
  });
  await expect(bills).toHaveCount(0);
  // The staff list keeps polling; stop answering before the page closes.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
