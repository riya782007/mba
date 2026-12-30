import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('landing page is accessible and the workspace overview is reachable', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'From the first tag',
  );
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.locator('.hero-art img').evaluate(async (image) => {
    if (image instanceof HTMLImageElement) await image.decode();
  });
  const path = testInfo.outputPath('landing-' + testInfo.project.name + '.png');
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach('landing-' + testInfo.project.name, {
    path,
    contentType: 'image/png',
  });
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
  await page.getByRole('link', { name: 'See how it works' }).click();
  await expect(page).toHaveURL(/#overview$/);
  await expect(
    page.getByRole('heading', { name: 'Check a purchase' }),
  ).toBeInViewport();
});

test('theme survives reload and Hindi navigation', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('link', { name: 'Read in Hindi' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi-IN');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'पहले लेबल से',
  );
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'लाइट थीम चुनें' }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('web health endpoint reports liveness', async ({ request }) => {
  const response = await request.get('/health');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});
