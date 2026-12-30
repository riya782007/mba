import { expect, type Page, test } from '@playwright/test';

import { signIn } from './sign-in';

const path = '/erp?shop=66666666-6666-4666-8666-666666666666';
async function enable(page: Page) {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
}
test('Find a report, restore filters and return through browser history', async ({
  page,
}) => {
  await enable(page);
  await page.goto(path);
  const find = page.getByRole('button', { name: /Find a screen/ });
  await expect(find).toBeVisible();
  const search = page.getByRole('combobox', { name: 'Find a screen' });
  // The shortcut listener attaches after hydration; press until it opens.
  await expect(async () => {
    await page.keyboard.press('Control+k');
    await expect(search).toBeVisible({ timeout: 1000 });
  }).toPass();
  await search.fill('dues');
  await expect(page.getByRole('dialog').getByRole('option')).toHaveCount(2);
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Vendor dues' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('As on', { exact: true }).fill('2026-11-30');
  await expect(page).toHaveURL(/to=2026-11-30/);
  await page.reload();
  await expect(page.getByLabel('As on', { exact: true })).toHaveValue(
    '2026-11-30',
  );
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Management dashboard' }),
  ).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel('As on', { exact: true })).toHaveValue(
    '2026-11-30',
  );
  await find.click();
  await search.fill('loyalty');
  await search.press('Enter');
  await expect(page).toHaveURL(/report=loyalty/);
  await expect(
    page.getByRole('button', { name: 'Loyalty reconciliation' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await find.click();
  await search.press('Escape');
  await expect(find).toBeFocused();
});
test('Counter role cannot navigate to reports via commands or a copied link', async ({
  page,
}) => {
  await enable(page);
  await page.route('**/api/me/erp/*', async (route) => {
    if (route.request().postDataJSON().action !== 'view')
      return route.continue();
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), role: 'manager' },
    });
  });
  await page.goto(path + '&tab=reports&report=loyalty');
  await expect(page.locator('nav button[aria-pressed=true]')).toHaveText(
    'Billing counter',
  );
  await page.getByRole('button', { name: /Find a screen/ }).click();
  // Counter staff get the team workspace, WhatsApp chats, the counter and the store day.
  await expect(page.getByRole('dialog').getByRole('option')).toHaveCount(4);
  await page.getByRole('combobox', { name: 'Find a screen' }).fill('report');
  await expect(page.getByText('No matching screens or reports')).toBeVisible();
});
