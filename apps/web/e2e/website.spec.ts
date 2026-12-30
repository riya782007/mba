import { randomUUID } from 'node:crypto';

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

import { signIn } from './sign-in';

async function seed(page: Page, slug: string, name: string) {
  await signIn(page);
  const org = randomUUID();
  await page.evaluate(
    async ({ org, name, slug }) => {
      const send = async (area: string, payload: unknown) => {
        const csrf =
          document.cookie
            .split('; ')
            .find((c) => c.startsWith('__Host-mba-csrf='))
            ?.split('=')[1] ?? '';
        const res = await fetch('/api/me/' + area + '/' + org, {
          method: 'POST',
          headers: {
            'x-csrf-token': csrf,
            'content-type': 'application/json',
            'idempotency-key': crypto.randomUUID(),
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(await res.text());
        return res.json();
      };
      const post = (payload: unknown) => send('catalogue', payload);
      const rack = (await post({ action: 'rack', code: 'A' })).id;
      for (const [i, style] of [
        'Pearl drops',
        'Lotus choker',
        'Meera bangles',
        'Hiba studs',
      ].entries()) {
        const item = await post({
          action: 'create',
          sku: 'JEWEL' + i,
          name: name + ' ' + style,
          article: String(i),
          supplier: 'Studio',
          pack: 1,
          colour: 'Gold',
          polish: 'Gold',
          size: 'S',
          details: {
            category: ['Earrings', 'Necklaces', 'Bangles', 'Earrings'][i],
            subcategory: '',
            style: 'Gold finish',
            tags: '',
          },
          rate: [125000, 249000, 159000, 85000][i],
          aliases: [],
        });
        await post({
          action: 'adjust',
          variant: item.id,
          rack,
          mode: 'opening',
          pieces: 3,
          version: 0,
          reason: 'Demo',
        });
      }
      await send('website', {
        action: 'settings',
        version: 0,
        settings: { slug, name, retail: true, trade: true },
      });
      const view = await send('website', { action: 'view' });
      await send('website', {
        action: 'publish',
        products: view.designs.map((p: { id: string }) => p.id),
        retail: true,
        trade: false,
      });
    },
    { org, slug, name },
  );
  return org;
}
test('website owner publishes, two hosts isolate designs, shopper checks the cart and dealer gate', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(240000);
  const suffix = randomUUID().slice(0, 8);
  const a = 'pearl-' + suffix,
    b = 'ruby-' + suffix;
  const org = await seed(page, a, 'Pearl House');
  const other = await browser.newPage({ baseURL: 'http://localhost:3100' });
  await seed(other, b, 'Ruby Lane');
  await page.goto('/website?shop=' + org);
  await expect(
    page.getByRole('heading', { name: 'Pearl House' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Designs', exact: true }).click();
  await expect(page.getByText('Pearl House Pearl drops')).toBeVisible();
  await expect(page.getByText('Ruby Lane Pearl drops')).toHaveCount(0);
  for (const [host, expected, hidden] of [
    [a, 'Pearl House', 'Ruby Lane'],
    [b, 'Ruby Lane', 'Pearl House'],
  ]) {
    await page.goto('http://' + host + '.localhost:3102/');
    await expect(
      page.getByText(expected + ' Pearl drops').first(),
    ).toBeVisible();
    await expect(page.getByText(hidden + ' Pearl drops')).toHaveCount(0);
    await expect(page.getByText('Studio')).toHaveCount(0);
    await expect(page.getByText(/Wholesale rate/)).toHaveCount(0);
  }
  const violations = (
    await new AxeBuilder({ page }).analyze()
  ).violations.filter((v) => ['critical', 'serious'].includes(v.impact ?? ''));
  expect(violations.map((x) => x.id)).toEqual([]);
  await page.getByText('Ruby Lane Pearl drops').first().click();
  await page.getByRole('button', { name: 'Add to bag' }).click();
  await page.getByRole('button', { name: 'Checkout', exact: true }).click();
  await expect(page.getByLabel('Full name')).toBeVisible();
  await page.goto('http://' + a + '.localhost:3102/');
  await expect(page.getByRole('button', { name: 'Bag (0)' })).toBeVisible();
  await page.goto('http://' + a + '.localhost:3102/trade');
  await expect(page.getByText('Dealer access')).toBeVisible();
  await expect(page.getByText('Pearl House Pearl drops')).toHaveCount(0);
  await page.goto('http://' + a + '.localhost:3102/catalog');
  await page.getByRole('button', { name: 'Select pieces to share' }).click();
  await page.locator('.piece-thumb').first().click();
  await expect(page.locator('.picked-rail button')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('collection.png') });
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.piece:visible')).toHaveCount(1);
  await expect(page.locator('.print-shortlist')).toContainText('Pearl House');
  await expect(page.locator('.print-shortlist')).not.toContainText('Ruby Lane');
  await other.close();
  expect(info.errors).toEqual([]);
});
