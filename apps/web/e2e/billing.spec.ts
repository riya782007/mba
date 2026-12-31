import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import AxeBuilder from '@axe-core/playwright';
import { scan as readSticker } from '@mba/billing';
import {
  defaultProfile,
  type Job,
  LabelView,
  layout,
  stickerProof,
} from '@mba/labels';
import { expect, type Page, test } from '@playwright/test';
import jsQR from 'jsqr';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { signIn } from './sign-in';

async function fixture(page: Page, packet = false) {
  test.setTimeout(150000);
  await signIn(page);
  const org = randomUUID();
  const issued = await page.evaluate(
    async ({ org, packet }) => {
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
            ...(packet
              ? { unit: 'packet', quantity: 3, pack: 6 }
              : { unit: 'piece', quantity: 50 }),
            cost: 5000,
            rate: packet ? 36000 : 10000,
          })),
        },
      });
      const { config } = await post('billing', { action: 'view' });
      await post('billing', {
        action: 'settings',
        version: 0,
        config: {
          ...config,
          seller: {
            ...config.seller,
            name: 'Demo Jewels',
            address: 'Delhi',
            state: '07',
            gstin: '07AAAAA0000A1Z0',
          },
          tax: { bps: 300, hsn: '7117' },
        },
      });
      await post('billing', {
        action: 'customer',
        name: 'Demo Customer',
        address: 'Jaipur',
        state: '08',
      });
      if (packet) {
        const { jobs } = await post('labels', {
          action: 'view',
          counter: 'Main',
        });
        return jobs[0].snapshot[0] as Job;
      }
    },
    { org, packet },
  );
  await page.goto('/en/billing?shop=' + org);
  await page
    .getByRole('heading', { name: 'New bill' })
    .waitFor({ timeout: 60000 });
  await page.getByLabel('Salesperson', { exact: true }).fill('Operator');
  await page
    .getByLabel('Customer', { exact: true })
    .selectOption({ label: 'Demo Customer' });
  return issued;
}
test('hold 50, sell 20, return 3 and reconcile khata', async ({ page }) => {
  await fixture(page);
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).first().click();
  await click('Estimate');
  await page
    .getByRole('button', { name: /Pearl drops/ })
    .first()
    .click();
  await page.getByLabel('Pieces', { exact: true }).first().fill('50');
  await click('Save estimate');
  await click('Hold stock');
  await click('Convert to bill');
  await page.getByLabel('Pieces', { exact: true }).first().fill('20');
  await click('Convert & save');
  await expect(page.getByText('₹2,000.00').first()).toBeVisible();
  await click('Return items');
  await page.getByLabel('Return quantity').fill('3');
  await page.getByLabel('Reason', { exact: true }).fill('Sample return');
  await click('Issue credit note');
  await click('Khata');
  await page
    .getByLabel('Customer', { exact: true })
    .selectOption({ label: 'Demo Customer' });
  await expect(page.getByText('₹1,700.00').first()).toBeVisible();
  await click('Counter');
  await expect(
    page.getByRole('button', { name: /Pearl drops/ }).first(),
  ).toContainText('33');
});
test('COD line removal releases stock and interstate GST is printed once', async ({
  page,
}) => {
  await fixture(page);
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).first().click();
  await click('Order');
  await page
    .getByRole('button', { name: /Pearl drops/ })
    .first()
    .click();
  await page
    .getByRole('button', { name: /Gold hoops/ })
    .first()
    .click();
  await click('Reserve order');
  await click('Edit order');
  await click('Remove Gold hoops');
  await click('Save changes');
  await click('Confirm as GST');
  await expect(page.getByText('IGST', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('₹2.91').first()).toBeVisible();
  await click('Counter');
  await expect(
    page.getByRole('button', { name: /Gold hoops/ }).first(),
  ).toContainText('50');
  await expect(
    page.getByRole('button', { name: /Pearl drops/ }).first(),
  ).toContainText('49');
});
test('offline sales post once on reconnect and issue distinct official numbers', async ({
  page,
  context,
}) => {
  await fixture(page);
  await context.setOffline(true);
  await expect(page.locator('.online')).toContainText('Offline');
  for (let i = 0; i < 5; i++) {
    await page
      .getByRole('button', { name: /Pearl drops/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Pay in full' }).click();
    await page.getByRole('button', { name: 'Save bill', exact: true }).click();
    await expect(
      page
        .getByText('Waiting to sync · ' + String(i + 1), { exact: false })
        .first(),
    ).toBeAttached();
  }
  await context.setOffline(false);
  await expect(page.getByText('Sync now')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /Pearl drops/ }).first(),
  ).toContainText('45');
  await context.setOffline(true);
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Sales register' }).click();
  await expect(page.locator('.record')).toHaveCount(5);
  expect(new Set(await page.locator('.record b').allTextContents()).size).toBe(
    5,
  );
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV', exact: true }).click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe('sales.csv');
  const csv = await readFile(await file.path(), 'utf8');
  const receipts = csv.split('\r\n').slice(1);
  expect(receipts).toHaveLength(5);
  expect(new Set(receipts).size).toBe(5);
  for (const row of receipts) expect(row).toContain('"100.00"');
});
test('counter and reporting screens have no serious accessibility issues', async ({
  page,
}) => {
  await fixture(page);
  for (const name of [
    'Counter',
    'Sales register',
    'Orders',
    'Khata',
    'Settings',
  ]) {
    await page.getByRole('button', { name, exact: true }).click();
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(
      violations
        .filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))
        .map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
});
test('scan a P1 sticker ten times and reprint a paid invoice without reposting', async ({
  page,
}) => {
  await fixture(page);
  const org = new URL(page.url()).searchParams.get('shop');
  const code = await page.evaluate(async (org) => {
    const csrf =
      document.cookie
        .split('; ')
        .find((c) => c.startsWith('__Host-mba-csrf='))
        ?.split('=')[1] ?? '';
    const response = await fetch('/api/me/labels/' + org, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': csrf,
        'idempotency-key': crypto.randomUUID(),
      },
      body: JSON.stringify({ action: 'view', counter: 'Main' }),
    });
    const { jobs } = await response.json();
    const { p, qtyOnLabel } = jobs[0].snapshot[0];
    return ['RJ2', p.code, qtyOnLabel, p.rate].join('-');
  }, org);
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).first().click();
  await click('Tax invoice');
  const input = page.locator('#scan');
  for (let n = 0; n < 10; n++) {
    await input.fill(code);
    await input.press('Enter');
  }
  await expect(page.getByLabel('Pieces', { exact: true })).toHaveValue('10');
  await click('Pay in full');
  await click('Save bill');
  await expect(page.locator('.paper')).toContainText('₹1,000.00');
  await page.evaluate(() => {
    window.print = () => undefined;
  });
  await click('Print / PDF');
  await expect(page.locator('.paper')).toContainText('Duplicate');
  for (const format of ['A4', 'A5', '80mm', '58mm']) {
    await page.getByRole('combobox', { name: 'Paper' }).selectOption(format);
    await click('Print / PDF');
    await expect(page.locator('.paper')).toContainText('₹1,000.00');
  }
  await click('Back to list');
  await expect(page.locator('.record')).toHaveCount(1);
  await click('Counter');
  await expect(
    page.getByRole('button', { name: /Pearl drops/ }).first(),
  ).toContainText('40');
});

test('counter shortcuts, settings edits and hidden validation stay usable on a short screen', async ({
  page,
}, info) => {
  await fixture(page);
  const desktop = info.project.name === 'desktop';
  if (desktop) await page.setViewportSize({ width: 1366, height: 768 });
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  const section = async (value: string) => {
    if (desktop)
      await page
        .locator('.prefs-nav button')
        .nth(
          [
            'seller',
            'style',
            'methods',
            'pricing',
            'scanner',
            'printer',
            'grants',
          ].indexOf(value),
        )
        .click();
    else await page.locator('.prefs-nav select').selectOption(value);
  };
  const search = page.locator('#scan');
  await search.fill('pd');
  await expect(page.getByRole('option', { name: /Pearl drops/ })).toBeVisible();
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(page.locator('.row')).toHaveCount(1);
  await click('Pay in full');
  await expect(page.locator(desktop ? '#finish' : '.jump')).toBeInViewport();
  await click('Settings');
  await expect(
    page.getByRole('button', { name: 'Save changes' }),
  ).toBeInViewport();
  if (desktop)
    await expect(page.getByLabel('Estimate hold days')).toBeInViewport();
  await page.getByLabel('Name', { exact: true }).fill('Marigold Jewellery');
  await section('methods');
  await page.getByRole('button', { name: /Add account/ }).click();
  await section('seller');
  await click('Save changes');
  await expect(
    page.getByLabel('Account', { exact: true }).last(),
  ).toBeFocused();
  await page.getByLabel('Account', { exact: true }).last().fill('Front desk');
  await click('Save changes');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await section('seller');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(
    'Marigold Jewellery',
  );
  for (const key of ['pricing', 'scanner', 'printer', 'grants']) {
    await section(key);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      key,
    ).toBeTruthy();
  }
  // Teach Newvora the shop's existing stickers from two scans.
  await section('scanner');
  const scanSticker = page.getByLabel('Scan a sticker');
  for (const raw of [
    'BUSY|RING|R1023|1499.00|1',
    'BUSY|CHAIN|C88A|3250.50|2',
  ]) {
    await scanSticker.fill(raw);
    await scanSticker.press('Enter');
  }
  await click('Work out the format');
  await expect(page.getByLabel('Part 2 means')).toHaveValue('style');
  await expect(
    page.getByText('Article R1023 · RING · ₹1,499 · 1 pcs'),
  ).toBeVisible();
  await page.getByLabel('Name for these stickers').fill('Busy stickers');
  await click('Save this sticker format');
  await expect(page.getByText(/Saved “Busy stickers”/)).toBeVisible();
  await click('Save changes');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await click('Counter');
  await expect(page.locator('.row')).toHaveCount(1);
});

test('on-device speech fills the item search and never adds stock without selection', async ({
  page,
}) => {
  await page.addInitScript(() => {
    class LocalSpeech {
      processLocally = false;
      onresult?: (r: unknown) => void;
      onend?: () => void;
      static available({ processLocally }: { processLocally: boolean }) {
        return Promise.resolve(processLocally ? 'available' : 'unavailable');
      }
      start() {
        if (!this.processLocally) throw new Error('local only');
        this.onresult?.({ results: [[{ transcript: 'गोल्ड' }]] });
        this.onend?.();
      }
      abort() {}
    }
    Object.defineProperty(window, 'SpeechRecognition', {
      value: LocalSpeech,
      configurable: true,
    });
  });
  await fixture(page);
  await page.getByRole('button', { name: 'Voice search' }).click();
  await expect(page.locator('#scan')).toHaveValue('गोल्ड');
  await expect(page.locator('#pos-results')).toContainText('Gold hoops');
  await expect(page.getByLabel('Pieces', { exact: true })).toHaveCount(0);
  await page.locator('#pos-results button').first().click();
  await expect(page.getByLabel('Pieces', { exact: true }).first()).toHaveValue(
    '1',
  );
});

test('an unknown supplier barcode needs an explicit rack and reuses the confirmed pack', async ({
  page,
}, info) => {
  await fixture(page);
  const input = page.locator('#scan');
  const scan = async (code: string) => {
    await input.fill(code);
    await input.press('Enter');
  };
  await scan('RJLOC|A1');
  await expect(page.locator('.link-sticker')).toHaveCount(0);
  await scan('00998877');
  const link = page.locator('.link-sticker');
  const save = link.getByRole('button', { name: 'Save sticker & add' });
  await expect(save).toBeDisabled();
  await link.getByLabel('Find item').fill('Pearl');
  await link.getByLabel('Item and rack').selectOption({ index: 1 });
  await link.getByLabel('Pieces per sticker').fill('51');
  await expect(save).toBeDisabled();
  const approval = link.getByRole('checkbox', { name: /Confirm pack/ });
  await approval.check();
  await expect(save).toBeEnabled();
  await link.getByLabel('Pieces per sticker').fill('52');
  await expect(save).toBeDisabled();
  await link.getByLabel('Pieces per sticker').fill('6');
  await expect(link.locator('output')).toContainText('600.00');
  await page.screenshot({ path: info.outputPath('sticker.png') });
  await save.click();
  await expect(page.getByLabel('Pieces', { exact: true })).toHaveValue('6');
  await scan('00998877');
  await expect(page.getByLabel('Pieces', { exact: true })).toHaveValue('12');
});
test('estimate print shows initials, a customer code and trade-code rates, the record keeps real amounts', async ({
  page,
}) => {
  await fixture(page);
  const org = new URL(page.url()).searchParams.get('shop');
  const post = (cmd: unknown) =>
    page.evaluate(
      async ({ org, cmd }) => {
        const csrf =
          document.cookie
            .split('; ')
            .find((c) => c.startsWith('__Host-mba-csrf='))
            ?.split('=')[1] ?? '';
        const response = await fetch('/api/me/billing/' + org, {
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
      },
      { org, cmd },
    );
  const { config, version, customers } = await post({ action: 'view' });
  const buyer = customers.find(
    (c: { name: string }) => c.name === 'Demo Customer',
  );
  await post({ action: 'customerCode', customer: buyer.id, code: 'DC1' });
  await post({
    action: 'settings',
    version,
    config: {
      ...config,
      estimatePrint: {
        initials: true,
        divisor: 10,
        hideGst: true,
        customerCode: true,
      },
    },
  });
  await page.reload();
  await page
    .getByRole('heading', { name: 'New bill' })
    .waitFor({ timeout: 60000 });
  await page.getByLabel('Salesperson', { exact: true }).fill('Operator');
  await page.getByLabel('Customer', { exact: true }).selectOption(buyer.id);
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).first().click();
  await click('Estimate');
  await page
    .getByRole('button', { name: /Pearl drops/ })
    .first()
    .click();
  await page.getByLabel('Pieces', { exact: true }).first().fill('10');
  await click('Save estimate');
  const paper = page.locator('.paper');
  await expect(paper.getByRole('heading', { level: 1 })).toHaveText('DJ');
  await expect(paper).not.toContainText('Demo Jewels');
  await expect(paper).toContainText('DC1');
  await expect(paper).not.toContainText('Demo Customer');
  await expect(paper).not.toContainText('GSTIN');
  await expect(paper).toContainText('× ₹100.00');
  await expect(paper).toContainText('Trade code ÷10 · 10.00');
  await expect(paper).toContainText('₹1,000.00');
  await expect(paper).toContainText('Quotation only');
  const { documents } = await post({ action: 'view' });
  const estimate = documents.find(
    (d: { kind: string }) => d.kind === 'estimate',
  );
  expect(estimate.snapshot.lines[0].rate).toBe(10000);
});

test('billing style preview, private drafts and reviewed party imports', async ({
  page,
}, info) => {
  await fixture(page);
  const desktop = info.project.name === 'desktop';
  if (desktop) await page.setViewportSize({ width: 1366, height: 768 });
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).first().click();
  const selectTab = async (name: 'style' | 'movein') => {
    if (desktop)
      await page
        .locator('.prefs-nav button')
        .nth(name === 'style' ? 1 : 7)
        .click();
    else await page.locator('.prefs-nav select').selectOption(name);
  };
  const widthOk = async () =>
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  await click('Settings');
  await selectTab('style');
  await page.getByRole('radio', { name: /Kachha and pakka/ }).check();
  await page.getByLabel(/Shop initials/).check();
  await page.getByLabel('Customer code only').check();
  await page.getByLabel('Trade code divisor').fill('10');
  const sample = page.locator('.quote-example');
  await expect(sample).toContainText('RK7');
  await expect(sample).toContainText('DJ');
  await expect(sample).toContainText('Trade code ÷10 · 50.00');
  await click('Save changes');
  await expect(page.getByLabel(/New code/)).toBeVisible();
  await widthOk();
  await page.screenshot({
    path: info.outputPath('style.png'),
    fullPage: !desktop,
  });
  if (desktop)
    await expect(page.getByRole('button', { name: 'Set code' })).toBeInViewport(
      { ratio: 1 },
    );
  await page.getByLabel(/New code/).fill('4567');
  await click('Set code');
  const unlock = async () => {
    await click('Unlock quotes');
    await page.getByLabel('Estimate screen lock', { exact: true }).fill('4567');
    await click('Unlock quotes');
    await expect(
      page.getByRole('button', { name: 'Lock quotes', exact: true }),
    ).toBeVisible();
  };
  await unlock();
  await click('Counter');
  // The global scanner must ignore fast PIN entry, including the terminator.
  await click('Lock quotes');
  await click('Unlock quotes');
  const pin = page.locator('.kachha-open input');
  await pin.pressSequentially('4567', { delay: 8 });
  await pin.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Lock quotes', exact: true }),
  ).toBeVisible();
  await expect(page.locator('#scan')).toHaveValue('');
  await expect(page.locator('.link-sticker')).toHaveCount(0);
  await click('Estimate · Kachha');
  await page
    .getByRole('button', { name: /Pearl drops/ })
    .first()
    .click();
  await click('Lock quotes');
  await expect(page.locator('.sale')).toHaveCount(0);
  await expect(page.locator('.paused-quote')).toBeVisible();
  await unlock();
  await expect(page.locator('.row')).toHaveCount(1);
  await click('Save estimate');
  await expect(page.locator('.paper')).toContainText('Quotation only');
  await click('Back to list');
  await page.getByText('Review old estimates', { exact: true }).click();
  await page.getByLabel('Older than (days)').fill('0');
  await page.locator('.kachha-archive input[type=checkbox]').first().check();
  await page
    .locator(
      '.kachha-archive input[type=text],.kachha-archive input:not([type])',
    )
    .fill('Duplicate quote');
  await click('Review selection');
  await expect(page.locator('.void-confirm')).toBeEnabled();
  await widthOk();
  await page.screenshot({
    path: info.outputPath('review.png'),
    fullPage: !desktop,
  });
  await click('Cancel');
  await expect(page.locator('.void-confirm')).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Unlock quotes' }),
  ).toBeVisible();
  await click('Settings');
  await selectTab('movein');
  const file = page.locator('.csv-pick input');
  const load = (amount: string) =>
    file.setInputFiles({
      name: 'sample.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'Name,Group,Opening Balance,Code\nLotus Sample,Sundry Debtors,' +
          amount +
          ',LS1\nDemo Vendor,Sundry Creditors,120 Cr,DV2\n',
      ),
    });
  await load('50O');
  await expect(page.locator('.move-panel [role=alert]')).toContainText(
    'Rows to check · 1',
  );
  await expect(page.getByRole('button', { name: /Bring in/ })).toBeDisabled();
  await load('५००');
  await expect(page.locator('.move-table')).toContainText('₹500.00');
  await widthOk();
  await page.screenshot({
    path: info.outputPath('import.png'),
    fullPage: !desktop,
  });
  await page.route(
    '**/api/me/billing/*',
    async (route) => {
      if (route.request().postDataJSON()?.action === 'importParties') {
        await route.fulfill({ status: 503, json: { code: 'RETRY' } });
        return;
      }
      await route.continue();
    },
    { times: 1 },
  );
  await click('Bring in 2 parties');
  await expect(page.locator('.move-panel [role=alert]')).toContainText(
    'Import stopped',
  );
  await click('Bring in 2 parties');
  await expect(page.locator('.move-panel').first()).toContainText('Added 2');
  await page.goto(page.url().replace('/en/billing', '/hi/billing'));
  await page.locator('nav button').last().click();
  await selectTab('style');
  await expect(page.locator('.style-fields')).toContainText('कच्चा');
  await widthOk();
  await page.screenshot({
    path: info.outputPath('hindi.png'),
    fullPage: !desktop,
  });
});

// Render the same artwork as browser printing and read the pixels at native
// printer resolution. A string constructed in the test would miss encoder bugs.
for (const payloadMode of ['rj2', 'sku'] as const) {
  test(
    'printed ' +
      payloadMode +
      ' QR bills two packets and deducts twelve pieces',
    async ({ page }, info) => {
      const job = await fixture(page, true);
      if (!job) throw new Error('Missing purchase sticker');
      const cfg = layout('Demo Jewels', {
        ...defaultProfile,
        preset: 'custom',
        offX: 0,
        payloadMode,
        symbology: 'qr',
      });
      const html = renderToStaticMarkup(
        createElement(LabelView, { cfg, p: job.p, qtyOnLabel: job.qtyOnLabel }),
      );
      const pixels = await page.evaluate(async (markup) => {
        const el = new DOMParser()
          .parseFromString(markup, 'text/html')
          .querySelector('svg');
        if (!el) throw new Error('No sticker artwork');
        const { width, height } = el.viewBox.baseVal;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('No canvas context');
        const image = new Image();
        image.src =
          'data:image/svg+xml;charset=utf-8,' +
          encodeURIComponent(el.outerHTML);
        await image.decode();
        ctx.drawImage(image, 0, 0, width, height);
        return {
          width,
          height,
          data: Array.from(ctx.getImageData(0, 0, width, height).data),
          png: canvas.toDataURL(),
        };
      }, html);
      await info.attach('Printed ' + payloadMode, {
        body: Buffer.from(pixels.png.split(',')[1] ?? '', 'base64'),
        contentType: 'image/png',
      });
      const code = jsQR(
        new Uint8ClampedArray(pixels.data),
        pixels.width,
        pixels.height,
      )?.data;
      expect(code).toBe(stickerProof(cfg, job).payload);
      if (!code) throw new Error('Cannot scan sticker');
      expect(readSticker(code)).toMatchObject({
        code: job.p.code,
        pieces: 6,
        rate: payloadMode === 'sku' ? undefined : 36000,
      });
      const click = (name: string) =>
        page.getByRole('button', { name, exact: true }).first().click();
      await click('Tax invoice');
      const input = page.locator('#scan');
      for (const qty of [6, 12]) {
        await input.fill(code);
        await input.press('Enter');
        await expect(page.getByLabel('Pieces', { exact: true })).toHaveValue(
          String(qty),
        );
      }
      await click('Pay in full');
      await click('Save bill');
      await expect(page.locator('.paper')).toContainText('₹4,320.00');
      await page
        .locator('.paper')
        .screenshot({ path: info.outputPath('bill-' + payloadMode + '.png') });
      await click('Back to list');
      await expect(page.locator('.record')).toHaveCount(1);
      await click('Counter');
      await expect(
        page.getByRole('button', { name: /Pearl drops/ }).first(),
      ).toContainText('6');
    },
  );
}

test('link an existing supplier QR in Catalogue and sell before stock at the verified shop price', async ({
  page,
}) => {
  await fixture(page);
  const org = new URL(page.url()).searchParams.get('shop');
  await page.goto('/en/catalogue?shop=' + org);
  await page.getByRole('button', { name: /New design/ }).click();
  const form = page.locator('form').filter({ hasText: 'Design name' });
  for (const [label, value] of Object.entries({
    'Design name': 'Ruby drops',
    Supplier: 'Demo',
    Article: 'RD',
    SKU: 'RUBY01',
    'Base wholesale (₹)': '150',
  })) {
    await form.getByLabel(label, { exact: true }).fill(value);
  }
  const reader = form.locator('.sticker-codes input').first();
  const valid = '{"s":"VENDOR42","r":33900,"q":2}';
  for (const raw of ['RJLOC|A1', '/p/%ZZ', '{"s":"A","q":0}']) {
    await reader.fill(raw);
    await reader.press('Enter');
    await expect(form.getByRole('alert')).toContainText(
      'Check the item sticker',
    );
  }
  await reader.fill(valid);
  await reader.press('Enter');
  await expect(form.locator('.sticker-codes code')).toHaveText('VENDOR42');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.locator('.tile').filter({ hasText: 'Ruby drops' }),
  ).toContainText('₹339');
  await page.goto('/en/billing?shop=' + org);
  await page.getByLabel('Salesperson', { exact: true }).fill('Operator');
  await page
    .getByLabel('Customer', { exact: true })
    .selectOption({ label: 'Demo Customer' });
  const input = page.locator('#scan');
  await input.fill(valid.replace('33900', '1'));
  await input.press('Enter');
  await expect(page.getByLabel('Pieces', { exact: true })).toHaveCount(0);
  await input.fill(valid);
  await input.press('Enter');
  await expect(page.getByLabel('Pieces', { exact: true })).toHaveValue('2');
  await page.getByRole('button', { name: 'Pay in full' }).click();
  await page.getByRole('button', { name: 'Save bill', exact: true }).click();
  await expect(page.locator('.paper')).toContainText('₹678.00');
});
