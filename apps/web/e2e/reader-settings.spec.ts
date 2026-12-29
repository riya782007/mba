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
