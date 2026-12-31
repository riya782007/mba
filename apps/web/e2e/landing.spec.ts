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

test('trial navigation stays tappable on narrow phones in both languages', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile', 'Small touch screens only');
  for (const path of ['/', '/hi']) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    for (const width of [320, 360, 375, 412]) {
      await page.setViewportSize({ width, height: 760 });
      const fits = await page.evaluate(() => {
        const controls = document.querySelectorAll<HTMLElement>(
          '.nav-controls > a,.nav-controls > button',
        );
        return (
          document.documentElement.scrollWidth <= innerWidth &&
          [...controls].every((el) => {
            if (!el.offsetWidth) return true;
            const rect = el.getBoundingClientRect();
            return (
              rect.left >= 0 &&
              rect.right <= innerWidth &&
              el.contains(
                document.elementFromPoint(
                  rect.left + rect.width / 2,
                  rect.top + rect.height / 2,
                ),
              )
            );
          })
        );
      });
      expect(fits, path + ' header at ' + width).toBe(true);
      await expect(page.locator('.nv-intro .nv-primary')).toBeInViewport();
    }
    await page.getByRole('button', { name: /Menu|मेनू/ }).click();
    await expect(
      page.locator('#mobile-nav-drawer a[href^="/auth/login"]'),
    ).toBeVisible();
  }
});

test('sample stock reacts locally and every feature opens its own demo', async ({
  page,
}, info) => {
  for (const lang of ['en', 'hi']) {
    await page.goto('/' + lang);
    if (info.project.name === 'mobile')
      await page.setViewportSize({ width: 360, height: 760 });
    const card = page.locator('.nv-tag');
    await expect(card).toBeInViewport();
    await expect(card.getByRole('status')).toContainText('10');
    await card.getByRole('button').click();
    await expect(card.getByRole('status')).toContainText('9');
    await page.screenshot({ path: info.outputPath('hero-' + lang + '.png') });
    const links = page.locator('.nv-tool');
    expect(
      await links.evaluateAll((els) =>
        els.map((el) => el.getAttribute('href')),
      ),
    ).toEqual(
      ['bill', 'save', 'scan', 'sites', 'whatsapp'].map(
        (tool) => '/' + lang + '/demo#' + tool,
      ),
    );
    await links.nth(2).click();
    await expect(page.locator('.dm-tabs [aria-pressed="true"]')).toContainText(
      lang === 'hi' ? 'स्कैन से बिल' : 'Scan to bill',
    );
  }
});
