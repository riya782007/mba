import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

test('items search reaches the next page and discards late results', async ({
  page,
}) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/me/erp/*', async (route) => {
    const x = route.request().postDataJSON();
    if (x.action !== 'styles') return route.continue();
    if (x.q === 'late') await gate;
    const name = x.q || (x.page ? 'Second page' : 'First page');
    await route.fulfill({
      json: {
        styles: [{ id: 'test', name, code: 'STY', hsn: '6109', items: 10 }],
        hasMore: !x.page && !x.q,
      },
    });
  });
  await page.goto('/erp?shop=66666666-6666-4666-8666-666666666666');
  await page.getByRole('button', { name: 'Items', exact: true }).click();
  await page.getByRole('button', { name: 'Next styles' }).click();
  await expect(page.getByText('Second page')).toBeVisible();
  const input = page.getByRole('searchbox', { name: 'Search styles' });
  const late = page.waitForRequest(
    (r) => r.postData()?.includes('"q":"late"') ?? false,
  );
  await input.fill('late');
  await late;
  await input.fill('नीला');
  await expect(page.getByText('नीला', { exact: true })).toBeVisible();
  const done = page.waitForResponse(
    (r) => r.request().postData()?.includes('"q":"late"') ?? false,
  );
  release();
  await done;
  await expect(page.getByText('नीला', { exact: true })).toBeVisible();
  await input.clear();
  await expect(page.getByText('First page')).toBeVisible();
});
