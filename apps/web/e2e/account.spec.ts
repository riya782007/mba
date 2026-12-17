import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

test('account preferences persist and the account screens are accessible', async ({
  page,
}, testInfo) => {
  await signIn(page);
  await expect(
    page.getByRole('heading', { name: 'No organizations yet' }),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('link', { name: 'Manage account' }).click();
  await expect(page.getByLabel('Full name')).toHaveValue('Test Founder');
  await expect(page.getByText('Signed in', { exact: true })).toBeVisible();
  await expect(page.getByText('You haven’t added a passkey.')).toBeVisible();
  const axe = () =>
    new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
  expect((await axe()).violations).toEqual([]);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const path = testInfo.outputPath('account-' + testInfo.project.name + '.png');
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach('account-' + testInfo.project.name, {
    path,
    contentType: 'image/png',
  });
  await page.getByLabel('Full name').fill('Updated Founder');
  await page.getByLabel('Time zone').fill('UTC');
  await page.getByLabel('Language').selectOption('hi-IN');
  await page
    .getByRole('combobox', { name: 'Theme', exact: true })
    .selectOption('dark');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi-IN');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByLabel('पूरा नाम')).toHaveValue('Updated Founder');
  await expect(page.getByLabel('समय क्षेत्र')).toHaveValue('UTC');
  await expect(page.getByLabel('भाषा')).toHaveValue('hi-IN');
  expect((await axe()).violations).toEqual([]);
});

test('deletion requires confirmation again after step-up and explains sole ownership', async ({
  page,
}) => {
  await signIn(page, '/account');
  let attempts = 0;
  await page.route('**/api/me', async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue();
    attempts++;
    return route.fulfill({
      status: attempts === 1 ? 401 : 409,
      json:
        attempts === 1
          ? { code: 'STEP_UP_REQUIRED' }
          : {
              code: 'ACCOUNT_SOLE_OWNER',
              organizations: [{ slug: 'studio', name: 'Studio' }],
            },
    });
  });
  const start = page.getByRole('button', {
    name: 'Delete account',
    exact: true,
  });
  await start.click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(attempts).toBe(0);
  await start.click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Delete account' })
    .click();
  await page.getByRole('link', { name: 'Verify sign-in' }).click();
  await page
    .getByLabel('Email code')
    .fill(await page.locator('#test-code').innerText());
  await page.getByRole('button', { name: 'Verify code' }).click();
  await expect(start).toBeVisible();
  expect(attempts).toBe(1);
  await start.click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Delete account' })
    .click();
  await expect(
    page.getByRole('link', { name: 'Transfer ownership of Studio' }),
  ).toHaveAttribute('href', '/orgs#org-studio');
  expect(attempts).toBe(2);
});

test('a platform passkey can be added and removed with confirmation', async ({
  page,
  context,
}) => {
  await signIn(page, '/account');
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  let registered = '';
  const list = [
    {
      credentialId: '',
      friendlyName: 'Device passkey',
      createdAt: '2026-01-01T01:00:00.000Z',
    },
  ];
  await page.route('**/api/me/passkeys', (route) =>
    route.fulfill({
      json: {
        passkeys: registered ? [{ ...list[0], credentialId: registered }] : [],
      },
    }),
  );
  await page.route('**/api/me/passkeys/start', (route) =>
    route.fulfill({
      json: {
        rp: { name: 'MBA' },
        user: {
          id: 'ZGVtby11c2Vy',
          name: 'fixture@example.invalid',
          displayName: 'Fixture',
        },
        challenge: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          residentKey: 'required',
          userVerification: 'required',
        },
        timeout: 30000,
      },
    }),
  );
  await page.route('**/api/me/passkeys/complete', async (route) => {
    const body = route.request().postDataJSON() as {
      credential: { id: string; response: { attestationObject: string } };
    };
    expect(body.credential.response.attestationObject.length).toBeGreaterThan(
      0,
    );
    registered = body.credential.id;
    return route.fulfill({ status: 204 });
  });
  await page.getByRole('button', { name: 'Add passkey' }).click();
  await expect(page.getByText('Device passkey', { exact: true })).toBeVisible();
  await page.route('**/api/me/passkeys/' + registered, async (route) => {
    expect(route.request().method()).toBe('DELETE');
    registered = '';
    return route.fulfill({ status: 204 });
  });
  await page.getByRole('button', { name: 'Remove passkey' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Remove passkey' })
    .click();
  await expect(page.getByText('Passkey removed.')).toBeVisible();
  expect(registered).toBe('');
});

test('a separate Cognito relying party takes enrollment back to managed sign-in', async ({
  page,
}) => {
  await signIn(page, '/account');
  await page.route('**/api/me/passkeys/start', (route) =>
    route.fulfill({
      json: {
        rp: { name: 'MBA', id: 'login.example.invalid' },
        user: { id: 'dXNlcg', name: 'demo', displayName: 'Demo' },
        challenge: 'dGVzdA',
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      },
    }),
  );
  await page.getByRole('button', { name: 'Add passkey' }).click();
  const managed = page.getByRole('link', { name: 'Open sign-in page' });
  await expect(managed).toHaveAttribute(
    'href',
    '/auth/login?returnTo=%2Faccount&prompt=login',
  );
});

test('a newly signed-in user can create a free organization and explore the 14-day trial workspace', async ({
  page,
}, testInfo) => {
  const slug = 'kesar-jewels-' + testInfo.project.name;
  await signIn(page);
  await expect(
    page.getByRole('heading', { name: 'No organizations yet' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Create Organization' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Organization name').fill('Kesar Jewels');
  await dialog.getByLabel('URL handle (optional)').fill('Bad Handle!');
  await dialog.getByRole('button', { name: 'Create Organization' }).click();
  await expect(dialog.getByRole('alert')).toContainText('lowercase letters');

  await dialog.getByLabel('URL handle (optional)').fill(slug);
  await dialog.getByRole('button', { name: 'Create Organization' }).click();

  await expect(page).toHaveURL(new RegExp(`/orgs/${slug}\\?welcome=1$`));
  await expect(
    page.getByRole('heading', { name: 'Kesar Jewels', level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('status')).toContainText('14-day free trial');
  await expect(page.getByText('Trial · 14 days left')).toBeVisible();
  await expect(page.getByText(`Owner · free · ${slug}`)).toBeVisible();
  await expect(page.getByRole('link', { name: /AI Labels/ })).toHaveAttribute(
    'href',
    /\/labels\?shop=/,
  );
  await expect(
    page.getByRole('link', { name: /Counter Billing POS/ }),
  ).toHaveAttribute('href', /\/billing\?shop=/);
  await expect(
    page.getByRole('link', { name: /Catalogue & Stock/ }),
  ).toHaveAttribute('href', /\/catalogue\?shop=/);

  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  await page.getByRole('button', { name: 'Create Organization' }).click();
  await dialog.getByLabel('Organization name').fill('Duplicate Shop');
  await dialog.getByLabel('URL handle (optional)').fill(slug);
  await dialog.getByRole('button', { name: 'Create Organization' }).click();
  await expect(dialog.getByRole('alert')).toContainText('already taken');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Kesar Jewels', level: 1 }),
  ).toBeVisible();
  await expect(page.getByText('Trial · 14 days left')).toBeVisible();
});
