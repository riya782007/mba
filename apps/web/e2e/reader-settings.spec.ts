import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

test('shop owner chooses a bill fallback and a separate dashboard model and confirms a single sample', async ({
  page,
}, info) => {
  test.setTimeout(120000);
  await signIn(page);
  const shop = randomUUID();
  const probes: string[] = [];
  await page.route('**/api/me/labels/' + shop, async (route) => {
    const command = route.request().postDataJSON() as {
      action: string;
      provider: string;
    };
    if (command.action === 'probe') {
      probes.push(command.provider);
      return route.fulfill({ json: { [command.provider]: true } });
    }
    if (command.action !== 'view') return route.continue();
    const response = await route.fetch({ timeout: 60000 });
    const body = await response.json();
    await route.fulfill({
      response,
      json: {
        ...body,
        providers: ['gemini', 'deepseek', 'openai', 'bedrock'],
        readerModels: {
          gemini: 'gemini-3.5-flash',
          deepseek: 'deepseek-flash',
          openai: 'gpt-5.4-mini',
          bedrock: 'AWS',
        },
        activeReaders: body.config?.readers ?? ['bedrock'],
      },
    });
  });
  await page.goto('/en/labels?shop=' + shop);
  await page
    .getByRole('button', { name: /AI readers/ })
    .click({ timeout: 60000 });
  const primary = page.getByLabel('First bill reader');
  await expect(primary).toHaveValue('bedrock');
  await primary.selectOption('gemini');
  await page.getByRole('checkbox', { name: 'DeepSeek' }).check();
  await page
    .getByLabel('Dashboard questions and summaries')
    .selectOption('deepseek');
  await page.getByLabel('Allow external bill reading').check();
  await page.getByRole('button', { name: 'Save shop settings' }).click();
  const reader = page.getByLabel('Test saved reader');
  await expect(reader.locator('option')).toHaveText(['Gemini', 'DeepSeek']);
  await reader.selectOption('deepseek');
  await expect(
    page.getByLabel('Dashboard questions and summaries'),
  ).toHaveValue('deepseek');
  const probe = page.getByRole('button', { name: 'Test reader', exact: true });
  page.once('dialog', (d) => d.dismiss());
  await probe.click();
  await expect(probe).toBeEnabled();
  expect(probes).toHaveLength(0);
  page.once('dialog', (d) => d.accept());
  await probe.click();
  const feedback = page.locator('.readerActions [role=status]');
  await expect(feedback).toContainText('DeepSeek ✓ Sample matched');
  await expect(feedback).toBeInViewport();
  expect(probes).toEqual(['deepseek']);
  await feedback.scrollIntoViewIfNeeded();
  await expect(page.locator('#reader-settings')).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath('reader-settings.png') });
});
