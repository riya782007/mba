import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';
test('shop identities cannot enter the Newvora console', async ({ page }) => {
  await signIn(page);
  await page.goto('/console');
  await expect(page.getByRole('heading', { name: 'Shops' })).toHaveCount(0);
  await expect(page).toHaveURL(/orgs$/);
  expect((await page.request.get('/api/me/console')).status()).toBe(403);
});
test('staff console works across languages and phone widths', async ({
  page,
}, info) => {
  const phone = info.project.name === 'mobile';
  await page.setViewportSize(
    phone ? { width: 360, height: 800 } : { width: 1366, height: 768 },
  );
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/staff', {
    headers: { 'x-playwright-fixture': '1' },
  });
  for (const locale of ['en', 'hi']) {
    await page.goto('/' + locale + '/console');
    await expect(page.locator('h1')).toHaveText(
      locale === 'en' ? 'Accounts' : 'खाते',
    );
    await expect(
      page.getByText(locale === 'en' ? 'No shop yet' : 'अभी दुकान नहीं').first(),
    ).toBeVisible();
    await expect(page.getByText('Lotus Studio').first()).toBeVisible();
    const scale = page.getByRole('button', {
      name: locale === 'en' ? 'Large text' : 'बड़ा टेक्स्ट',
    });
    await scale.click();
    expect(
      await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(locale + '-large-' + info.project.name + '.png'),
    });
    await scale.click();
    for (const theme of ['light', 'dark']) {
      await page.evaluate(
        (t) => (document.documentElement.dataset.theme = t),
        theme,
      );
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      expect(
        await page.evaluate(
          () => document.body.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: info.outputPath(
          locale + '-' + theme + '-' + info.project.name + '.png',
        ),
      });
    }
  }
  await page.goto('/console');
  await page.getByText('Lotus Studio').first().click();
  await expect(page.getByText('Extend trial')).toBeVisible();
  await page.getByRole('button', { name: 'View as shop' }).click();
  await expect(page.getByRole('heading', { name: 'Read only' })).toBeVisible();
  await expect(page.getByText('Extend trial')).toHaveCount(0);
  await page.getByRole('button', { name: 'Plans & prices' }).click();
  await expect(page.getByText('₹2,360.00').first()).toBeVisible();
  const issues = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(issues.violations).toEqual([]);
});
