import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';
test('report questions show verified facts and guidance follows the current screen', async ({
  page,
}) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=66666666-6666-4666-8666-666666666666');
  const how = page.locator('details.training');
  await expect(how.locator('summary')).toContainText('Dashboard');
  await how.locator('summary').click();
  await how.getByRole('button', { name: 'हिंदी' }).click();
  await expect(how).toContainText('अवधि');
  const ask = page
    .getByRole('region', { name: 'What changed' })
    .locator('form');
  await ask.getByLabel('Ask about this period').fill('Bikri kitni hai?');
  await ask.getByRole('button', { name: 'Ask', exact: true }).click();
  const netSales = (
    await page.locator('.tdCards > div').first().locator('strong').innerText()
  ).replace(/\.00$/, '');
  await expect(ask.locator('[aria-live]')).toContainText(
    'Sales were ' + netSales,
  );
  await page
    .getByRole('button', { name: 'Purchase planning', exact: true })
    .click();
  await expect(how).toHaveJSProperty('open', false);
  await page.getByLabel('Seasonal demand').selectOption('25');
  await page.getByRole('button', { name: 'Show suggestions' }).click();
  await expect(page.getByText(/Scenario applied/)).toContainText('+25%');
  await expect
    .poll(() => page.evaluate(() => document.body.scrollWidth <= innerWidth))
    .toBe(true);
});

test('invoice photo prepares a partial receipt only after checking quantities and price', async ({
  page,
}) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  let reads = 0;
  await page.route('**/api/me/labels/*', async (route) => {
    expect(route.request().postDataJSON().action).toBe('read');
    reads++;
    const quantity = reads === 1 ? 6 : 3;
    const amount = quantity * 372000;
    await route.fulfill({
      json: {
        supplier: 'Tiruppur Knits',
        bill: 'TK/882',
        lineCount: 1,
        total: amount,
        lines: [
          {
            sr: '1',
            article: 'TEE101-M-BLACK',
            name: 'Tee',
            unit: 'dozen',
            quantity,
            pack: 12,
            cost: 372000,
            amount,
          },
        ],
      },
    });
  });
  await page.goto(
    '/erp?shop=66666666-6666-4666-8666-666666666666&tab=purchase',
  );
  await page.getByText('Match supplier invoice to open orders').click();
  const data = await page.evaluate(
    () => document.createElement('canvas').toDataURL().split(',')[1] ?? '',
  );
  await page.getByLabel('Supplier bill photo').setInputFiles({
    name: 'synthetic.png',
    mimeType: 'image/png',
    buffer: Buffer.from(data, 'base64'),
  });
  const compare = async () => {
    await page.getByRole('button', { name: 'Read invoice photo' }).click();
    await page.getByRole('button', { name: 'Compare as pieces' }).click();
  };
  await compare();
  await expect(page.getByText(/Over quantity/)).toBeVisible();
  await expect(page.locator('.invoiceCheck')).toContainText('+12');
  await expect(page.locator('.invoiceCheck')).toContainText('Open on PO · 60');
  const review = page.getByRole('button', { name: /Review matched receipt/ });
  await expect(review).toHaveCount(0);
  page.on('dialog', (dialog) => dialog.accept());
  await compare();
  await review.click();
  await expect(page.getByText('Receive against MUM/2627/00011')).toBeVisible();
  await expect(page.locator('input[name=ref]')).toHaveValue('TK/882');
  await expect(page.getByLabel('Quantity', { exact: true })).toHaveValue('36');
  expect(reads).toBe(2);
});
