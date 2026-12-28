import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';
test('two offline tabs on one device commit separate sequential receipts', async ({
  page,
  context,
}) => {
  test.slow();
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  const url = '/erp?shop=66666666-6666-4666-8666-666666666666&tab=counter';
  await page.goto(url);
  await page
    .getByRole('button', { name: 'Billing counter', exact: true })
    .click();
  await page.getByRole('button', { name: 'Open day' }).click();
  await expect(page.getByText('Day open:')).toBeVisible();
  const panel = page.getByRole('region', { name: 'This counter' });
  await panel.getByText('Set up offline billing').click();
  await panel.getByLabel('New counter code').fill('c1');
  await panel.getByRole('button', { name: 'Add counter (manager)' }).click();
  await expect(panel.getByText(/copy of 3 items/)).toBeVisible();
  const second = await context.newPage();
  await second.goto(url);
  await second
    .getByRole('button', { name: 'Billing counter', exact: true })
    .click();
  await expect(second.getByText(/copy of 3 items/)).toBeVisible();
  await context.setOffline(true);
  const tabs = [page, second];
  await Promise.all(
    tabs.map(async (p) => {
      await expect(p.getByText(/^Offline: bills are kept/)).toBeVisible();
      await p
        .getByRole('searchbox', { name: 'Barcode, SKU or name' })
        .fill('TEE');
      await p.getByRole('button', { name: /TEE101-M-BLACK/ }).click();
      await expect(p.getByText('To pay')).toBeVisible();
      await p.getByRole('spinbutton', { name: 'UPI', exact: true }).focus();
    }),
  );
  const receipts = await Promise.all(
    tabs.map(async (p) => {
      await p.getByRole('button', { name: 'Save bill' }).click();
      return (await p.getByText(/Bill saved · MUM1C1/).innerText()).match(
        /MUM1C1\/\d+\/(\d+)/,
      )?.[1];
    }),
  );
  expect(receipts.sort()).toEqual(['000001', '000002']);
  await second.close();
  // The surviving tab must replay both sales with their original numbers.
  const sent: { seq: number; ref: string }[] = [];
  page.on('response', (response) => {
    const req = response.request();
    if (
      !response.ok() ||
      req.method() !== 'POST' ||
      !req.url().includes('/api/me/erp/')
    )
      return;
    const body = req.postDataJSON();
    if (body.action === 'bill' && body.offline)
      sent.push({ seq: body.offline.seq, ref: body.clientRef });
  });
  await context.setOffline(false);
  await expect(panel.getByText('Online', { exact: true })).toBeVisible();
  await expect(panel.getByText(/bills waiting to be sent/)).toBeHidden();
  expect(sent.map((s) => s.seq).sort()).toEqual([1, 2]);
  expect(new Set(sent.map((s) => s.ref)).size).toBe(2);
});
