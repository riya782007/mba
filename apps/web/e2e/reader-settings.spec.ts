import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

test('bill processing needs one permission and no model selection', async ({
  page,
}, info) => {
  test.setTimeout(120000);
  await signIn(page);
  const shop = randomUUID(),
    probes: unknown[] = [];
  await page.route('**/api/me/labels/' + shop, async (route) => {
    const command = route.request().postDataJSON();
    if (command.action !== 'probe') return route.continue();
    probes.push(command);
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/en/labels?shop=' + shop + '&tab=settings');
  const rules = page.locator('#shop-rules');
  await expect(rules).toBeVisible({ timeout: 60000 });
  await expect(rules.getByRole('combobox')).toHaveCount(0);
  await expect(rules).not.toContainText(
    /gemini|deepseek|bedrock|openai|groq|llama/i,
  );
  const permission = page.getByLabel('Read bills from photos');
  await expect(permission).not.toBeChecked();
  await permission.check();
  const save = page.getByRole('button', { name: 'Save shop settings' });
  await save.click();
  const probe = page.getByRole('button', { name: 'Test sample', exact: true });
  await expect(probe).toBeVisible();
  page.once('dialog', (d) => d.dismiss());
  await probe.click();
  expect(probes).toHaveLength(0);
  page.once('dialog', (d) => d.accept());
  await probe.click();
  const feedback = rules.locator('.readerActions [role=status]');
  await expect(feedback).toContainText('2 × ₹100 = ₹200');
  await expect(feedback).toBeInViewport();
  expect(probes).toEqual([{ action: 'probe' }]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({
    path: info.outputPath('reader-settings.png'),
    scale: 'css',
  });
  await permission.uncheck();
  await save.click();
  await expect(probe).toHaveCount(0);
});

test('a daily limit keeps the current supplier and makes manual entry available', async ({
  page,
}, info) => {
  test.setTimeout(120000);
  await signIn(page);
  const shop = randomUUID();
  let upload = '',
    reads = 0;
  await page.route('**/api/me/labels/' + shop, async (route) => {
    const command = route.request().postDataJSON() as {
      action: string;
      data?: string;
    };
    if (command.action === 'upload') {
      upload = command.data ?? '';
      return route.fulfill({
        status: 503,
        json: { code: 'STORAGE_UNAVAILABLE' },
      });
    }
    if (command.action === 'read') {
      reads++;
      return route.fulfill({ status: 429, json: { code: 'AI_DAILY_LIMIT' } });
    }
    return route.continue();
  });
  await page.goto('/en/labels?shop=' + shop + '&tab=settings');
  await page.getByLabel('Read bills from photos').check();
  await page.getByRole('button', { name: 'Save shop settings' }).click();
  await page.getByRole('button', { name: 'Purchase', exact: true }).click();
  const img = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 2400;
    c.height = 1200;
    return c.toDataURL('image/png').split(',')[1] ?? '';
  });
  await page.locator('input[type=file]').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(img, 'base64'),
  });
  const supplier = page.getByLabel('Supplier', { exact: true });
  await supplier.fill('Sample');
  const read = page.getByRole('button', { name: 'Read bill photo' });
  await read.click();
  await expect(page.getByText(/reached today’s limit/)).toBeVisible();
  await expect(supplier).toHaveValue('Sample');
  await expect(page.getByLabel('Quantity', { exact: true })).toBeEditable();
  await expect(read).toBeEnabled();
  expect(reads).toBe(1);
  const dims = await page.evaluate(async (b) => {
    const el = new Image();
    el.src = 'data:image/jpeg;base64,' + b;
    await el.decode();
    return [el.width, el.height];
  }, upload);
  expect(dims).toEqual([1600, 800]);
  await page.screenshot({ path: info.outputPath('limit.png') });
});
