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
  // Two labels in one photo: the shop line is the same on both.
  await expect(twin.getByText(/Read 2 labels/)).toBeVisible();
  await expect(
    twin.getByText('Same on every label', { exact: true }),
  ).toHaveCount(1);
  await expect(
    twin.getByText('Label size: checked against one label'),
  ).toBeVisible();
  // Costs of two labelled pieces teach five letters (word MAKETIRPUS for 1…0).
  await twin.getByLabel('Cost of MKT').fill('135');
  await twin.getByLabel('Cost of AE').fill('24');
  await expect(twin.getByLabel('Letter for 1')).toHaveValue('M');
  await expect(twin.getByLabel('Letter for 4')).toHaveValue('E');
  await expect(
    twin.getByText(/writes the cost in rupees \(₹135 → MKT\)/),
  ).toBeVisible();
  await expect(
    twin.getByText(/Still needed: the letters for 6, 7, 8, 9, 0/),
  ).toBeVisible();
  await expect(
    twin.getByText('Cost code letters: 5 of 10 known'),
  ).toBeVisible();
  // A word that contradicts the labels is refused.
  await twin.getByLabel('Cost code word').fill('ZAKETIRPUS');
  await expect(
    twin.getByText('This word does not match the codes on your labels.'),
  ).toBeVisible();
  const save = twin.getByRole('button', { name: 'Save and use this label' });
  await expect(save).toBeDisabled();
  await twin.getByLabel('Cost code word').fill('');
  for (const [d, l] of [
    ['6', 'I'],
    ['7', 'R'],
    ['8', 'P'],
    ['9', 'U'],
    ['0', 'S'],
  ] as const)
    await twin.getByLabel('Letter for ' + d, { exact: true }).fill(l);
  await expect(
    twin.getByText('Cost code letters: 10 of 10 known'),
  ).toBeVisible();
  const box = await twin.boundingBox();
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width + 1);
  await save.click();
  await expect(
    twin.getByText(
      'Cost code saved: labels write the cost in rupees, like yours',
    ),
  ).toBeVisible({ timeout: 30000 });
  await expect(
    twin.getByText('Newvora remembers these answers for next time'),
  ).toBeVisible();
  // Reopening shows what was learned instead of asking again.
  await twin.getByRole('button', { name: 'Copy another label' }).click();
  await expect(
    twin.getByText(/Already learned from 2 of your labels/),
  ).toBeVisible();
  await twin.getByRole('button', { name: 'Check and change it' }).click();
  await expect(twin.locator('input[value="Silver Studio"]')).toBeVisible();
  await expect(
    twin.getByText(/Your cost code word is already saved/),
  ).toBeVisible();
});
