import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

test('copies the shop label from a photo and saves it for printing', async ({
  page,
}) => {
  test.setTimeout(120000);
  await signIn(page);
  await page.goto('/en/labels?shop=' + randomUUID());
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click({ timeout: 60000 });
  await click('Settings');
  await page.getByLabel('Read bills from photos').check();
  await click('Save shop settings');
  const twin = page.locator('.label-twin');
  await twin.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(
    twin.getByRole('heading', { name: 'Copy my label' }),
  ).toBeVisible();
  const img = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = 300;
    const c = canvas.getContext('2d');
    if (!c) throw new Error();
    c.fillStyle = 'white';
    c.fillRect(0, 0, 600, 300);
    c.fillStyle = 'black';
    c.font = '28px sans-serif';
    c.fillText('Silver Studio   PD-24   ₹115   MKT', 30, 150);
    return canvas.toDataURL('image/jpeg').split(',')[1] ?? '';
  });
  await expect(twin.locator('input[type=file]')).toBeEnabled({
    timeout: 60000,
  });
  await twin.locator('input[type=file]').setInputFiles({
    name: 'label.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(img, 'base64'),
  });
  await expect(twin.getByText('Your new label')).toBeVisible({
    timeout: 60000,
  });
  await expect(twin.locator('input[value="PD-24"]')).toBeVisible();
  await expect(twin.getByLabel('Cost code word')).toBeVisible();
  await expect(
    twin.getByRole('button', { name: 'Save and use this label' }),
  ).toBeVisible();
  const box = await twin.boundingBox();
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width + 1);
});
