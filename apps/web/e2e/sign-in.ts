import { expect, type Page } from '@playwright/test';

export async function signIn(page: Page, returnTo = '/orgs') {
  await page.goto('/auth/login?' + new URLSearchParams({ returnTo }));
  const otp = await page.locator('#test-code').innerText();
  await page.getByLabel('Email code').fill(otp);
  await page.getByRole('button', { name: 'Verify code' }).click();
  await expect(page).toHaveURL(new URL(returnTo, 'http://127.0.0.1:3100').href);
}
