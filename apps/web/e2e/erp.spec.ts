import { readFile } from 'node:fs/promises';

import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

import { workbook } from './fixtures/workbook';
import { signIn } from './sign-in';

const shop = '66666666-6666-4666-8666-666666666666';

test('ERP locks after its trial and every setup and stock screen fits phones and desktops', async ({
  page,
}, info) => {
  await signIn(page);
  await page.goto('/erp?shop=' + shop);
  await expect(
    page.getByRole('heading', { name: 'Your free ERP trial has ended' }),
  ).toBeVisible();
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.reload();
  // A new shop sees what is left to set up, starting with the next step.
  const guide = page.getByRole('region', { name: 'Get your shop ready' });
  await expect(guide.getByText('5 of 8 done.', { exact: false })).toBeVisible();
  await expect(guide.getByRole('link', { name: 'Open Labels' })).toHaveClass(
    /primary/,
  );
  const tabs: [string, string][] = [
    ['Legal entities', 'Add legal entity'],
    ['Stores & warehouses', 'Add store or warehouse'],
    ['Document numbers', 'Add numbering series'],
    ['Period locks', 'Close a period'],
    ['Items', 'New style (size × colour grid)'],
    ['Vendors', 'Add vendor'],
    ['Purchasing', 'New purchase order or direct receipt'],
    ['Transfers', 'Send stock'],
    ['Stock', 'Stock book'],
  ];
  for (const [tab, heading] of tabs) {
    await page.getByRole('button', { name: tab, exact: true }).click();
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    expect(
      await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(tab.replace(/\W+/g, '-') + '.png'),
      fullPage: true,
    });
  }
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  // Goods beyond clothing get their own GST rate, and a unit can say it is
  // not registered for GST.
  await page
    .getByRole('button', { name: 'Legal entities', exact: true })
    .click();
  const rates = page.getByRole('region', { name: 'GST rates' });
  await rates.getByLabel('HSN').fill('7113');
  await rates.getByLabel('GST rate %').fill('3');
  await rates.getByRole('button', { name: 'Add rate' }).click();
  await expect(rates.getByText('HSN 7113')).toBeVisible();
  await expect(rates.getByText('GST rate saved')).toBeVisible();
  await expect(
    page
      .locator('form', { hasText: 'Add legal entity' })
      .getByLabel('GST registration'),
  ).toHaveValue('regular');
  await page.screenshot({
    path: info.outputPath('gst-rates.png'),
    fullPage: true,
  });

  // GST Rule 46: the numbering form refuses numbers longer than 16 characters.
  await page
    .getByRole('button', { name: 'Document numbers', exact: true })
    .click();
  await page.getByLabel('Prefix').fill('MUM/2627/ABC');
  await expect(page.getByText('too long for GST')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();

  // Size x colour grid preview and the GST band for the MRP.
  await page.getByRole('button', { name: 'Items', exact: true }).click();
  await page
    .getByLabel('Colours (comma separated)')
    .fill('Black, Navy, Off White');
  await page.getByLabel('MRP ₹').fill('2999');
  await expect(page.getByText('12 SKUs will be created')).toBeVisible();
  await expect(page.getByText(/18% GST/)).toBeVisible();

  // Labels for a style's items go to a label counter's print queue.
  await page.getByRole('button', { name: /TEE101 Crew Neck Tee/ }).click();
  await page.getByLabel('Labels for TEE101-M-BLACK').fill('3');
  await expect(
    page.getByRole('button', { name: 'Print labels for TEE101' }),
  ).toHaveText('Print 5 labels');
  await page.getByRole('button', { name: 'Print labels for TEE101' }).click();
  await expect(
    page.getByText('Sent 5 labels to the Main counter queue.'),
  ).toBeVisible();

  const sent = page.getByRole('link', { name: 'Open Labels', exact: true });
  await expect(sent).toHaveAttribute(
    'href',
    new RegExp(
      '/en/labels\\?shop=' +
        shop +
        '&tab=queue&counter=Main\\+counter&job=[0-9a-f-]+$',
    ),
  );
  // E10: import from Excel. Cells pasted from Excel are checked by the server
  // first; nothing is imported while any row has an error.
  const cells = [
    'Style code\tStyle name\tHSN\tSize\tColour\tMRP\tWSP',
    'TEE101\t\t\tL\tBlack\t999\t600',
    'TEE101\t\t\tM\tBlack\t999\t600',
    'POLO7\tPique polo\t6105\tM\tNavy\t1499\t1600',
  ];
  await page.getByLabel('Or paste cells from Excel').fill(cells.join('\n'));
  await page.getByRole('button', { name: 'Read pasted cells' }).click();
  await page.getByRole('button', { name: 'Check 3 rows' }).click();
  await expect(page.getByText('Prices must be WSP ≤ RSP ≤ MRP')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Import/ })).toHaveCount(0);
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath('import-errors.png'),
    fullPage: true,
  });
  const importAxe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(importAxe.violations).toEqual([]);
  await page
    .getByLabel('Or paste cells from Excel')
    .fill(cells.join('\n').replace('\t1600', '\t900'));
  await page.getByRole('button', { name: 'Read pasted cells' }).click();
  await page.getByRole('button', { name: 'Check 3 rows' }).click();
  await page.getByLabel('Show only rows with errors or notes').uncheck();
  await expect(page.getByRole('cell', { name: 'Already there' })).toBeVisible();
  await page.getByRole('button', { name: 'Import 2 items' }).click();
  await expect(
    page.getByText('Imported 2 items · new styles: 1'),
  ).toBeVisible();

  // E11: vendor price lists fill purchase order rates.
  await page.getByRole('button', { name: 'Vendors', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Vendor price list' }),
  ).toBeVisible();
  await page.getByLabel('Style code or SKU').fill('tee101-m-black');
  await page.getByLabel('Purchase rate ₹ (before GST)').fill('290');
  await page.getByRole('button', { name: 'Save rate' }).click();
  await expect(page.getByText('Rate saved')).toBeVisible();
  await expect(page.getByText('TEE101-M-BLACK')).toBeVisible();
  await page.getByRole('button', { name: 'Purchasing', exact: true }).click();
  await expect(page.getByText('Above list rate')).toBeVisible();
  await page.getByLabel('Add item (SKU, barcode or name)').fill('TEE');
  await page.getByRole('button', { name: /TEE101-L-BLACK/ }).click();
  await expect(page.getByLabel('Rate ₹')).toHaveValue('300');
  await expect(page.getByText('List ₹300.00')).toBeVisible();
  await page.getByLabel('Rate ₹').fill('320');
  await expect(page.getByText('Above list ₹300.00')).toBeVisible();
  await page.screenshot({
    path: info.outputPath('po-list-rate.png'),
    fullPage: true,
  });

  // A goods receipt prints one label a piece on the label printer.
  await page.getByRole('button', { name: 'Labels for MUM/2627/00030' }).click();
  await page
    .getByRole('button', { name: 'Print labels for MUM/2627/00030' })
    .click();
  await expect(
    page.getByText('Sent 6 labels to the Main counter queue.'),
  ).toBeVisible();

  // Alternate-item receipt: off-white tees arrive for the black ones ordered.
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await page
    .getByRole('button', { name: 'Other size or colour' })
    .first()
    .click();
  await page
    .getByLabel('Received item for TEE101-M-BLACK')
    .selectOption({ label: 'TEE101-M-OFFWHITE (instead)' });
  const receipt = page.waitForRequest(
    (r) =>
      r.method() === 'POST' && (r.postData() ?? '').includes('"action":"grc"'),
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await receipt).postDataJSON().lines[0]).toMatchObject({
    item: '44444444-4444-4444-8444-444444444443',
    alternate: true,
  });
  await expect(page.getByText('Goods received into stock')).toBeVisible();

  // E13: opening stock from pasted cells, checked before it is saved.
  await page.getByRole('button', { name: 'Stock', exact: true }).click();
  await page
    .getByLabel('Or paste stock cells from Excel')
    .fill('SKU\tQty\tRate\nTEE101-M-BLACK\t12\t300\nNOPE\t1\t1');
  await page.getByRole('button', { name: 'Read pasted stock' }).click();
  await page.getByRole('button', { name: 'Check stock rows: 2' }).click();
  await expect(
    page.getByText('No item with this SKU or barcode; import items first'),
  ).toBeVisible();
  await page.getByLabel('Excel or CSV file').setInputFiles(
    workbook([
      ['SKU', 'Qty', 'Rate'],
      ['TEE101-M-BLACK', 12, 300],
    ]),
  );
  await page.getByRole('button', { name: 'Check stock rows: 1' }).click();
  await page
    .getByRole('button', { name: 'Save opening stock (₹3,600.00)' })
    .click();
  await expect(
    page.getByText('Opening stock saved · items: 1 · value ₹3,600.00'),
  ).toBeVisible();

  // E16: a stock count shows every difference from the books before saving.
  await page
    .getByLabel('Or paste counted cells from Excel')
    .fill('SKU\tQty\nTEE101-M-BLACK\t8\nTEE101-L-BLACK\t5');
  await page.getByRole('button', { name: 'Read pasted count' }).click();
  await page
    .getByRole('button', { name: 'Compare with the books: 2 rows' })
    .click();
  await expect(page.getByText('2 · ₹600.00')).toBeVisible();
  await expect(page.getByText('1 · ₹250.00')).toBeVisible();
  await page
    .getByRole('button', { name: 'Save count and adjust 2 items' })
    .click();
  await expect(
    page.getByText('Count saved · short 2 (₹600.00) · extra 1 (₹250.00)'),
  ).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Past counts' })
      .getByText('₹600.00')
      .first(),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);

  // Receiving a transfer with a shortage demands a reason.
  await page.getByRole('button', { name: 'Transfers', exact: true }).click();
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await page.getByLabel('Received').fill('29');
  await expect(page.getByLabel('Shortage reason')).toBeVisible();
  await page.screenshot({
    path: info.outputPath('receive-shortage.png'),
    fullPage: true,
  });

  // Finance: switch on, then every view.
  await page.getByRole('button', { name: 'Finance', exact: true }).click();
  await page.getByRole('button', { name: 'Switch on finance' }).click();
  await expect(
    page.getByRole('heading', { name: 'Trial balance' }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('finance-trial.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Vendor bills' }).click();
  await page
    .getByRole('combobox', { name: 'Vendor', exact: true })
    .selectOption({ label: 'TK · Tiruppur Knits' });
  await page.getByRole('checkbox').first().check();
  await expect(
    page.getByPlaceholder('Billed rate ₹ if different'),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('finance-bills.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Journal voucher' }).click();
  await page.getByLabel('Debit ₹').first().fill('100');
  await page.getByLabel('Credit ₹').nth(1).fill('90');
  await expect(page.getByText('not balanced')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Post', exact: true }),
  ).toBeDisabled();
  await page.screenshot({
    path: info.outputPath('finance-journal.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Payments' }).click();
  await expect(
    page.getByRole('heading', { name: 'Pay a vendor' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Ledgers' }).click();
  await page
    .getByRole('combobox', { name: 'Account or vendor' })
    .selectOption({ label: 'TK · Tiruppur Knits' });
  await expect(page.getByText('Paid by NEFT UTR123')).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath('finance-ledger.png'),
    fullPage: true,
  });
  const financeAxe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(financeAxe.violations).toEqual([]);

  await page.goto('/hi/erp?shop=' + shop);
  await expect(
    page.getByRole('button', { name: 'कानूनी इकाइयाँ' }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath('hindi.png'), fullPage: true });
});

test('offline counter: bills with no internet and sends them later', async ({
  page,
  context,
}, info) => {
  // Many steps with the network on and off; it has run past 30 s on CI.
  test.slow();
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page
    .getByRole('button', { name: 'Billing counter', exact: true })
    .click();
  await page.getByRole('button', { name: 'Open day' }).click();
  await expect(page.getByText('Day open:')).toBeVisible();
  const panel = page.getByRole('region', { name: 'This counter' });
  await panel.getByText('Set up offline billing').click();
  await panel.getByLabel('New counter code').fill('c1');
  await panel.getByRole('button', { name: 'Add counter (manager)' }).click();
  await expect(
    panel.getByText(/Counter C1 · bills numbered MUM1C1/),
  ).toBeVisible();
  await expect(panel.getByText(/copy of 3 items/)).toBeVisible();

  // The page is kept on this device so it can reopen with no internet.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        await navigator.serviceWorker.ready;
        const cache = await caches.open('mba-erp-shell-v2');
        const files = performance
          .getEntriesByType('resource')
          .map((e) => e.name)
          .filter((u) => new URL(u).pathname.startsWith('/_next/static/'));
        for (const f of files) if (!(await cache.match(f))) return false;
        return Boolean(await cache.match(location.href));
      }),
    )
    .toBe(true);

  // The internet drops: the counter keeps billing from its saved copy.
  await context.setOffline(true);
  await expect(panel.getByText(/^Offline: bills are kept/)).toBeVisible();
  await expect(page.getByText('Return or exchange')).toBeHidden();
  await page
    .getByRole('searchbox', { name: 'Barcode, SKU or name' })
    .fill('TEE');
  await page.getByRole('button', { name: /TEE101-M-BLACK/ }).click();
  await page.getByRole('spinbutton', { name: 'Quantity' }).fill('2');
  await expect(page.getByText('To pay')).toBeVisible();
  await page.getByRole('spinbutton', { name: 'UPI', exact: true }).focus();
  await page.getByRole('button', { name: 'Save bill' }).click();
  await expect(page.getByText('Bill saved · MUM1C1/26/000001')).toBeVisible();
  await expect(
    page.getByText(/^Saved on this device with no internet/),
  ).toBeVisible();
  await expect(panel.getByText(/1 bills waiting to be sent/)).toBeVisible();
  // The shopper still gets a full tax invoice, built on this device.
  const offPaper = page.getByRole('article', { name: 'Tax invoice' });
  await expect(offPaper.getByText('TAX INVOICE')).toBeVisible();
  await expect(offPaper.getByText('GSTIN 27AAPFU0939F1ZV')).toBeVisible();
  await expect(offPaper.getByText('12 Link Road, Andheri West')).toBeVisible();
  const printer = page.locator('.invoicePrinter summary');
  await printer.click();
  for (const width of ['58mm', '80mm']) {
    await page.getByLabel('Printer paper').selectOption(width);
    await expect(offPaper).toHaveAttribute('data-width', width);
    const layout = await offPaper.locator('.invoiceSeller').evaluate((el) => {
      const children = Array.from(el.children);
      return (
        children.every((node, i) => {
          const bounds = node.getBoundingClientRect();
          const previous = children[i - 1];
          return (
            bounds.width >= el.clientWidth - 1 &&
            (!previous ||
              previous.getBoundingClientRect().bottom <= bounds.top) &&
            (!node.textContent?.startsWith('GSTIN') ||
              bounds.height <=
                Number.parseFloat(getComputedStyle(node).lineHeight) + 1)
          );
        }) && el.scrollWidth <= el.clientWidth
      );
    });
    expect(layout).toBe(true);
    await offPaper.screenshot({
      path: info.outputPath('invoice-' + width + '.png'),
    });
  }
  await printer.click();
  await expect(offPaper.getByText(/^HSN 6109/)).toBeVisible();
  await expect(
    offPaper.getByText('Billed with no internet on this counter.'),
  ).toBeVisible();
  await expect(offPaper.getByText(/^Rupees .+ only$/)).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.screenshot({
    path: info.outputPath('offline-receipt.png'),
    fullPage: true,
  });

  // The page is reopened with the internet still down: billing carries on.
  await page.reload();
  await expect(
    page.getByText(/^No internet\. The billing counter works from this device/),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Legal entities', exact: true }),
  ).toBeHidden();
  await expect(panel.getByText(/1 bills waiting to be sent/)).toBeVisible();
  await page.screenshot({
    path: info.outputPath('offline-reopened.png'),
    fullPage: true,
  });

  // Back online: the waiting bill goes to the office on its own.
  await context.setOffline(false);
  await expect(panel.getByText('Online', { exact: true })).toBeVisible();
  await expect(panel.getByText(/bills waiting to be sent/)).toBeHidden();
});

test('store counter: promotions, a bill with change, a return and the day end', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  const fits = async () =>
    expect(
      await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
    ).toBe(true);
  const axe = async () =>
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze()
      ).violations,
    ).toEqual([]);

  await page
    .getByRole('button', { name: 'Offers and points', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'New promotion' }),
  ).toBeVisible();
  await expect(page.getByText('TEE2 · Two tees 20% off')).toBeVisible();
  await fits();
  await axe();
  await page.screenshot({
    path: info.outputPath('promotions.png'),
    fullPage: true,
  });

  // Loyalty points: set the program, then close points that ran out.
  await expect(page.getByText(/Not set up yet/)).toBeVisible();
  await page.getByLabel('Points per ₹100 paid').fill('5');
  await page.getByLabel('Value of 1 point (₹)').fill('1');
  await page.getByLabel('Days points last (0 = never)').fill('365');
  await page.getByLabel('Fewest points a customer can use').fill('50');
  await page.getByLabel('Most of a bill points can pay (%)').fill('50');
  await page.getByRole('button', { name: 'Save rules' }).click();
  await expect(page.getByText('Loyalty rules saved')).toBeVisible();
  await expect(
    page.getByText(/Running now: 5 points per ₹100 · 1 point = ₹1\.00/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close expired points' }).click();
  await expect(
    page.getByText('Closed 40 expired points worth ₹40.00'),
  ).toBeVisible();
  await fits();
  await axe();
  await page.screenshot({
    path: info.outputPath('loyalty-settings.png'),
    fullPage: true,
  });

  await page
    .getByRole('button', { name: 'Billing counter', exact: true })
    .click();
  await page.getByRole('button', { name: 'Open day' }).click();
  await expect(page.getByText('Day open:')).toBeVisible();
  await page
    .getByRole('searchbox', { name: 'Barcode, SKU or name' })
    .fill('TEE');
  await page.getByRole('button', { name: /TEE101-M-BLACK/ }).click();
  await page.getByRole('spinbutton', { name: 'Quantity' }).fill('2');
  await expect(page.getByText('Offer TEE2')).toBeVisible();
  // The bill can wait while the next shopper pays, then come back.
  await page.getByRole('button', { name: 'Hold bill' }).click();
  const onHold = page.getByRole('region', { name: 'Bills on hold' });
  await expect(onHold.getByText(/^2 pieces · held at /)).toBeVisible();
  await expect(page.getByText('Nothing on the bill yet.')).toBeVisible();
  await onHold.getByRole('button', { name: 'Resume' }).click();
  await expect(onHold).toBeHidden();
  await expect(page.getByRole('spinbutton', { name: 'Quantity' })).toHaveValue(
    '2',
  );
  await expect(page.getByText('Offer TEE2')).toBeVisible();
  // The customer pays ₹120 of it with points.
  await page.getByLabel('Customer mobile (optional)').fill('9876543210');
  // The privacy notice shows before the number is used.
  await expect(page.getByText(/^We use your mobile number/)).toBeVisible();
  await page.getByRole('button', { name: 'Use 120 points (₹120.00)' }).click();
  await expect(
    page.getByRole('spinbutton', { name: 'Points', exact: true }),
  ).toHaveValue('120.00');
  // The bill names who served the shopper.
  await page
    .getByLabel('Salesperson')
    .selectOption({ label: 'RK · Ravi Kumar' });
  await expect(page.getByText(/· RK$/)).toBeVisible();
  const cash = page.getByRole('spinbutton', { name: 'Cash', exact: true });
  // A fast cashier can leave the tender before its suggested amount is selected.
  await cash.evaluate(async (box) => {
    box.focus();
    box.blur();
    await new Promise(requestAnimationFrame);
  });
  await expect(cash).not.toBeFocused();
  await expect(cash).toHaveValue('1318.00');
  await page.getByLabel('Cash handed over (₹)').fill('1500');
  await expect(page.getByText('Change to return')).toBeVisible();
  await expect(page.getByText('Change to return')).toHaveText(
    'Change to return: ₹182.00',
  );
  await fits();
  await axe();
  await page.screenshot({
    path: info.outputPath('counter-bill.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Save bill' }).click();
  await expect(page.getByText('Bill saved · MB/00043')).toBeVisible();
  await expect(page.getByText('Change given')).toBeVisible();
  await expect(page.getByText('₹182.00', { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      '120 points used · 65 points earned · balance 65 points (₹65.00)',
    ),
  ).toBeVisible();
  // The printed bill is a GST tax invoice.
  const paper = page.getByRole('article', { name: 'Tax invoice' });
  await expect(paper.getByText('TAX INVOICE', { exact: true })).toBeVisible();
  await expect(paper.getByText('GSTIN 27AAPFU0939F1ZV')).toBeVisible();
  await expect(paper.getByText(/^HSN 6109 · GST 5%/)).toBeVisible();
  await expect(
    paper.getByText('Rupees one thousand four hundred and thirty-eight only'),
  ).toBeVisible();
  await expect(paper.getByText('XXXXXX3210')).toBeVisible();
  // Paper width and where bills print are set once on this counter.
  await page.getByText('Printer: print box · 80 mm').click();
  await page.getByLabel('Printer paper').selectOption('58mm');
  await expect(paper).toHaveAttribute('data-width', '58mm');
  await expect(
    page.getByLabel('Print to').locator('option', {
      hasText: 'Receipt printer through QZ Tray',
    }),
  ).toHaveCount(1);
  await expect(
    page.getByRole('button', { name: 'Print invoice' }),
  ).toBeVisible();
  await fits();
  await axe();
  await page.screenshot({
    path: info.outputPath('counter-receipt.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Next customer' }).click();

  // A refund needs the original bill and a reason.
  await page.getByText('Return or exchange').click();
  await page.getByLabel('Bill number or customer mobile').fill('MB/00042');
  await page.getByRole('button', { name: 'Find bill' }).click();
  await page.getByRole('spinbutton', { name: 'Pieces back' }).fill('1');
  await expect(page.getByText('Refund', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Save refund' }),
  ).toBeDisabled();
  await page.getByLabel('Reason for return').fill('Too small');
  await page.getByRole('spinbutton', { name: 'Cash', exact: true }).focus();
  await expect(page.getByRole('button', { name: 'Save refund' })).toBeEnabled();
  await fits();
  await page.screenshot({
    path: info.outputPath('counter-refund.png'),
    fullPage: true,
  });

  await page.getByRole('button', { name: 'Store day', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Close the day' }),
  ).toBeVisible();
  await page.getByLabel('Value (₹)').fill('500');
  await page.getByRole('button', { name: 'Sell voucher' }).click();
  await expect(
    page.getByText('Gift voucher GVK7M2Q9X4PA valid till 2027-12-17'),
  ).toBeVisible();
  await page
    .getByRole('group', { name: /Priya/ })
    .getByRole('checkbox')
    .first()
    .click();
  await expect(
    page.getByRole('group', { name: /Priya/ }).getByRole('checkbox').first(),
  ).toBeChecked();
  await page.getByLabel('Cash sent to bank (₹)').fill('2344');
  await page.getByLabel('Float kept for tomorrow (₹)').fill('2000');
  await expect(page.getByText('Short (−) / excess').last()).toBeVisible();
  // A reprint from the day's bills says DUPLICATE.
  await page.getByRole('button', { name: 'Print copy' }).click();
  await expect(page.getByText('TAX INVOICE · DUPLICATE')).toBeVisible();
  await fits();
  await axe();
  await page.screenshot({
    path: info.outputPath('store-day.png'),
    fullPage: true,
  });
});

test('sales and distribution: credit hold, pick and dispatch, invoices, credit notes and receipts', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  const check = async (name: string) => {
    expect(
      await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
    ).toBe(true);
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
    await page.screenshot({
      path: info.outputPath(name + '.png'),
      fullPage: true,
    });
  };
  await page
    .getByRole('button', { name: 'Sales & distribution', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'New sales order' }),
  ).toBeVisible();
  await expect(page.getByText('Credit hold')).toBeVisible();
  await page
    .getByRole('searchbox', { name: 'Find item by SKU or name' })
    .fill('TEE');
  await page.getByRole('button', { name: /TEE101-M-BLACK/ }).click();
  await check('sales-orders');
  await page.getByRole('button', { name: 'Pick & dispatch' }).click();
  await expect(page.getByText('to pick 3')).toBeVisible();
  await page.getByRole('spinbutton', { name: 'Dispatch' }).fill('3');
  await page.getByRole('button', { name: 'Make delivery challan' }).click();
  await expect(page.getByText('Challan made · DC/00012')).toBeVisible();

  await page.getByRole('button', { name: 'Invoices & credit notes' }).click();
  await page.getByRole('checkbox', { name: /DC\/00011/ }).check();
  await page.getByRole('button', { name: 'Make GST invoice' }).click();
  await expect(page.getByText('Invoice made · INV/00032')).toBeVisible();
  await page.getByRole('button', { name: 'Credit note', exact: true }).click();
  await expect(page.getByText('can return 8')).toBeVisible();
  await check('sales-invoices');

  await page.getByRole('button', { name: 'Receipts', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Money received from a customer' }),
  ).toBeVisible();
  // E-invoice JSON: missing address first, then a download once it's added.
  await page.getByRole('button', { name: 'Invoices & credit notes' }).click();
  await page.getByRole('button', { name: 'E-invoice JSON' }).first().click();
  await expect(
    page.getByRole('heading', { name: "INV/00031 can't be e-invoiced yet" }),
  ).toBeVisible();
  await expect(
    page.getByText('The customer: add a 6-digit PIN code.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Customers', exact: true }).click();
  await expect(page.getByText('Bengaluru Traders')).toBeVisible();
  await page.getByText('Add e-invoice address').first().click();
  const address = page.getByRole('form', { name: 'E-invoice address' });
  await address.getByLabel('Billing address').fill('12 MG Road');
  await address.getByLabel('Town or city').fill('Bengaluru');
  await address.getByLabel('PIN code').fill('560001');
  await address.getByRole('button', { name: 'Save address' }).click();
  await expect(page.getByText('Address saved')).toBeVisible();
  await page.getByRole('button', { name: 'Invoices & credit notes' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'E-invoice JSON' }).first().click();
  expect((await download).suggestedFilename()).toBe('einvoice-INV_00031.json');
  await page.getByRole('button', { name: 'Customers', exact: true }).click();
  await page.getByRole('button', { name: 'Price lists', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'New price list' }),
  ).toBeVisible();
  await check('sales-prices');

  // Shop-in-shop: the department store's sales report bills the store.
  await page.getByRole('button', { name: 'Shop-in-shop', exact: true }).click();
  await expect(page.getByRole('cell', { name: '25.00%' })).toBeVisible();
  await page
    .getByRole('textbox', { name: 'Store report number' })
    .fill('PHX-DEC-1');
  await page
    .getByRole('textbox', { name: 'Or paste report cells from Excel' })
    .fill('SKU\tQty\tValue\nTEE101-M-BLACK\t2\t1798\nNOPE\t1\t10');
  await page.getByRole('button', { name: 'Read pasted report' }).click();
  await page.getByRole('button', { name: 'Check report rows: 2' }).click();
  await expect(
    page.getByText('No item with this SKU or barcode'),
  ).toBeVisible();
  await check('sales-sis');
  await page.getByLabel('Excel or CSV file').setInputFiles(
    workbook([
      ['SKU', 'Qty', 'Value'],
      ['TEE101-M-BLACK', 2, 1798],
    ]),
  );
  await page.getByRole('button', { name: 'Check report rows: 1' }).click();
  await page
    .getByRole('button', { name: 'Save report and bill the store (₹1,348.50)' })
    .click();
  await expect(
    page.getByText('Sales report saved · invoice INV/00033 for ₹1,349.00'),
  ).toBeVisible();

  // Franchise stores: kept for sell-through only.
  await page
    .getByRole('button', { name: 'Franchise stores', exact: true })
    .click();
  await page
    .getByRole('textbox', { name: 'Franchise report number' })
    .fill('NSK-DEC-1');
  await page
    .getByRole('textbox', { name: 'Or paste franchise report cells' })
    .fill('SKU\tQty\tValue\nTEE101-M-BLACK\t3\t2500');
  await page
    .getByRole('button', { name: 'Read pasted franchise report' })
    .click();
  await page.getByRole('button', { name: 'Check franchise rows: 1' }).click();
  await check('sales-franchise');
  await page
    .getByRole('button', { name: 'Save franchise report (₹2,500.00)' })
    .click();
  await expect(
    page.getByText('Franchise report saved · sale value ₹2,500.00'),
  ).toBeVisible();
});

test('GST returns: GSTR-1 tables, GSTR-3B set-off and a GSTR-2B file match', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  const check = async (name: string) => {
    expect(
      await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
    ).toBe(true);
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
    await page.screenshot({
      path: info.outputPath(name + '.png'),
      fullPage: true,
    });
  };
  await page.getByRole('button', { name: 'GST returns', exact: true }).click();
  await page.getByRole('button', { name: 'Prepare GSTR-1' }).click();
  await expect(page.getByRole('heading', { name: /GSTR-1 ·/ })).toBeVisible();
  await expect(page.getByText('INV/00031').first()).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'HSN CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/^gstr1-hsn-/);
  await check('gstr1');
  await page.getByRole('button', { name: 'GSTR-3B', exact: true }).click();
  await expect(page.getByText('Total cash to pay')).toBeVisible();
  await check('gstr3b');
  await page.getByRole('button', { name: 'GSTR-2B match' }).click();
  await page.getByLabel(/GSTR-2B file/).setInputFiles({
    name: 'gstr2b.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        data: {
          docdata: {
            b2b: [
              {
                ctin: '33AAPFU0939F1Z2',
                inv: [
                  {
                    inum: 'TK/2026/0042',
                    txval: 3100,
                    igst: 155,
                    cgst: 0,
                    sgst: 0,
                  },
                  {
                    inum: 'TK/2026/0043',
                    txval: 500,
                    igst: 25,
                    cgst: 0,
                    sgst: 0,
                  },
                ],
              },
            ],
          },
        },
      }),
    ),
  });
  await expect(page.getByRole('cell', { name: 'In file only' })).toBeVisible();
  await expect(
    page.getByRole('cell', { name: 'TK/2026/0042 · Tiruppur Knits' }),
  ).toBeVisible();
  await check('gstr2b');

  // E12: TDS return for the quarter with the deposit due dates.
  await page.getByRole('button', { name: 'TDS return (26Q)' }).click();
  await page.getByRole('button', { name: 'Prepare TDS return' }).click();
  await expect(page.getByRole('cell', { name: 'AAPFU0939F' })).toBeVisible();
  await expect(
    page.getByRole('cell', { name: '2027-01-07' }).first(),
  ).toBeVisible();
  await expect(
    page.getByText('Rows needing attention before filing: 1'),
  ).toBeVisible();
  await check('tds');
});

test('production: BOM, job order, receive at landed cost and close', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page.getByRole('button', { name: 'Production', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'New job order' }),
  ).toBeVisible();
  await expect(page.getByText('At job worker ₹3,310.00')).toBeVisible();
  await page.getByRole('button', { name: 'Work on it' }).click();
  await expect(
    page.getByText(/JO\/00003 · SHIRT-STD-WHITE · pending 10/),
  ).toBeVisible();
  await page
    .getByRole('spinbutton', { name: 'Pieces', exact: true })
    .first()
    .fill('10');
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(
    page.getByText('Received at landed cost · JR/00002'),
  ).toBeVisible();
  await page.getByRole('searchbox', { name: 'Finished item' }).fill('TEE');
  await page
    .getByRole('button', { name: /TEE101-M-BLACK/ })
    .first()
    .click();
  // Cost sheet: ₹331 of material + ₹150 job charge + ₹10 overheads.
  await page
    .getByRole('spinbutton', { name: 'Overheads per piece ₹' })
    .fill('10');
  await page.getByRole('button', { name: 'Work out cost sheet' }).click();
  await expect(page.getByText('₹491.00')).toBeVisible();
  await expect(page.getByText('₹1,031.10')).toBeVisible();
  // Editing any input must hide the old price until the new calculation returns.
  await page
    .getByRole('spinbutton', { name: 'Overheads per piece ₹' })
    .fill('20');
  await expect(page.getByText('₹1,031.10')).toHaveCount(0);
  await page.getByRole('button', { name: 'Work out cost sheet' }).click();
  await expect(page.getByText('₹1,052.10')).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.screenshot({
    path: info.outputPath('production.png'),
    fullPage: true,
  });
});

test('reports: loyalty liability matches the ledger and flags differences', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await page.getByRole('button', { name: 'Loyalty reconciliation' }).click();
  await page.getByLabel('From', { exact: true }).fill('2026-12-01');
  const end = page.getByLabel('To', { exact: true });
  await end.fill('2026-12-31');
  const run = page.getByRole('button', { name: 'Show report' });
  await run.click();
  const report = page.getByRole('region', {
    name: 'Loyalty reconciliation',
    exact: true,
  });
  await expect(report.getByText('Balanced', { exact: true })).toBeVisible();
  await expect(
    report.getByRole('row', { name: 'Closing balance 115 ₹115.00' }),
  ).toBeVisible();
  const download = page.waitForEvent('download');
  await report.getByRole('button', { name: 'Download CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('loyalty-2026-12-01-2026-12-31.csv');
  const csv = await readFile(await file.path(), 'utf8');
  expect(csv).toContain('MH,2026-12-01,2026-12-31,Redeemed,-30,-30.00');
  expect(csv).toContain('MH,2026-12-01,2026-12-31,Next 30 days,40,40.00');
  await expect(
    report.getByRole('row', { name: 'Next 30 days 40 ₹40.00' }),
  ).toBeVisible();
  await expect(
    report.getByRole('row', { name: 'Awaiting expiry posting 10 ₹10.00' }),
  ).toBeVisible();
  await expect(
    report.getByRole('row', { name: 'No expiry 15 ₹15.00' }),
  ).toBeVisible();
  await end.fill('2026-12-30');
  await expect(report).toHaveCount(0);
  await run.click();
  await expect(report.getByText('Difference of ₹5.00')).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await report.screenshot({ path: info.outputPath('loyalty-report.png') });
  await end.fill('2026-11-30');
  await run.click();
  await expect(page.getByText('Choose a valid date range.')).toBeVisible();
  await expect(report).toHaveCount(0);
  await page.goto('/hi/erp?shop=' + shop);
  await page.getByRole('button', { name: 'रिपोर्ट', exact: true }).click();
  await page.getByRole('button', { name: 'लॉयल्टी अंकों का मिलान' }).click();
  await page.getByLabel('से', { exact: true }).fill('2026-12-01');
  await page.getByLabel('तक', { exact: true }).fill('2026-12-31');
  await page.getByRole('button', { name: 'रिपोर्ट दिखाएँ' }).click();
  const hindi = page.getByRole('region', {
    name: 'लॉयल्टी अंकों का मिलान',
    exact: true,
  });
  await expect(
    hindi.getByRole('row', { name: 'अगले 30 दिन 40 ₹40.00' }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await hindi.screenshot({ path: info.outputPath('loyalty-report-hi.png') });
});

test('reports: sales register, cross-tab, ageing and statements', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await page.getByRole('button', { name: 'Show report' }).click();
  await expect(page.getByRole('cell', { name: 'TEE101' })).toBeVisible();
  for (const [name, cell] of [
    ['Store × month', '2026-12'],
    ['Stock ageing', '180+ days'],
    ['Customer dues', 'Bengaluru Traders'],
    ['P&L and balance sheet', 'Profit to date'],
  ] as [string, string][]) {
    await page.getByRole('button', { name, exact: true }).click();
    await page.getByRole('button', { name: 'Show report' }).click();
    await expect(page.getByText(cell, { exact: true }).first()).toBeVisible();
  }
  // Restock: Andheri needs 21 days of black M tees; the warehouse's 5 go
  // first, the rest is to buy, and Phoenix's unsold tees show as idle.
  await page.getByRole('button', { name: 'Show suggestions' }).click();
  const restock = page.getByRole('region', { name: 'Restock suggestions' });
  await expect(restock.getByRole('cell', { name: 'WH1' })).toBeVisible();
  await expect(restock.getByRole('cell', { name: 'Buy' })).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: 'Idle stock' })
      .getByRole('cell', { name: '₹900.00' }),
  ).toBeVisible();
  // Store customers: Asha is a regular and the top spender; the lapsed
  // group holds only the shopper last seen in July.
  await page.getByRole('button', { name: 'Show customers' }).click();
  const customers = page.getByRole('region', { name: 'Store customers' });
  await expect(
    customers.getByRole('cell', { name: 'Regular · ★' }),
  ).toBeVisible();
  // The select sits inside its label, so its name also holds the chosen
  // option ("Group Everyone"); match the start only.
  await page.getByRole('combobox', { name: /^Group\b/ }).selectOption('lapsed');
  await page.getByRole('button', { name: 'Show customers' }).click();
  await expect(customers.getByRole('row')).toHaveCount(2);
  await customers.getByRole('button', { name: '9812345678' }).click();
  const history = page.getByRole('region', { name: 'Customer history' });
  await expect(history.getByRole('cell', { name: 'MB/00042' })).toBeVisible();
  // Consent: record a yes, then erase the shopper. Only Asha agreed to
  // offers once the erased shopper drops out of the list.
  await expect(history.getByText('No consent recorded')).toBeVisible();
  await history.getByRole('button', { name: 'Record yes to offers' }).click();
  await expect(history.getByText(/^Agreed to offers/)).toBeVisible();
  await history.getByText('Erase this customer').click();
  await history.getByLabel('Type the mobile number again').fill('9812345678');
  await history.getByLabel('Reason').fill('Asked to be forgotten');
  await history.getByRole('button', { name: 'Erase customer' }).click();
  await expect(
    page.getByText(/^Erased: number removed from 2 bills/),
  ).toBeVisible();
  await page.getByRole('combobox', { name: /^Group\b/ }).selectOption('');
  await page.getByLabel('Only those who agreed to offers').check();
  await page.getByRole('button', { name: 'Show customers' }).click();
  await expect(customers.getByRole('row')).toHaveCount(2);
  await expect(customers.getByRole('cell', { name: 'Agreed' })).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.screenshot({
    path: info.outputPath('reports.png'),
    fullPage: true,
  });
});

test('bank and year end: statement upload, booking charges, debit note', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page.getByRole('button', { name: 'Finance', exact: true }).click();
  // Open Books before setup returns, as on a slow connection at the counter.
  await page.route('**/api/me/erp/' + shop, async (route) => {
    if (route.request().postDataJSON()?.action === 'financeSetup') {
      await page
        .getByRole('heading', { name: 'Bank reconciliation' })
        .waitFor();
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Switch on finance' }).click();
  await page
    .getByRole('button', { name: 'Bank & year end', exact: true })
    .click();
  await expect(page.getByText('Balance as per bank')).toBeVisible();
  await expect(
    page.getByRole('combobox', { name: 'Book to account' }),
  ).toHaveCount(0);
  await page.getByLabel(/Bank statement/).setInputFiles({
    name: 'statement.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'Date,Narration,Chq/Ref No,Withdrawal Amt,Deposit Amt\n01/12/2026,Capital,,,"10,000.00"\n11/12/2026,NEFT Tiruppur Knits,UTR123,2000.00,\n31/12/2026,Account charges,,2.50,\n',
    ),
  });
  await expect(page.getByText(/matched automatically/)).toBeVisible();
  await page
    .getByRole('combobox', { name: 'Book to account' })
    .selectOption({ label: '5900 · Bank charges' });
  await page.getByRole('button', { name: 'Book', exact: true }).click();
  await expect(
    page.getByText('Everything on the statement is in the books.'),
  ).toBeVisible();
  await page
    .getByRole('combobox', { name: 'Vendor bill' })
    .selectOption({ index: 1 });
  await page.getByRole('spinbutton', { name: 'Pieces back' }).fill('2');
  await page.getByLabel('Reason').fill('Stitching defect');
  await page.getByRole('button', { name: 'Make debit note' }).click();
  await expect(page.getByText('Debit note made · DN/00001')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Close the financial year' }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.screenshot({ path: info.outputPath('books.png'), fullPage: true });
});

test('workbook import checks values, protects barcodes and invalidates the previous dry run', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page.getByRole('button', { name: 'Items', exact: true }).click();
  const upload = page.getByLabel('Excel or CSV file');
  const rows = [
    [
      'Style code',
      'Style name',
      'HSN',
      'Brand',
      'Size',
      'Colour',
      'MRP',
      'Barcode',
    ],
    [
      'LINEN7',
      'Linen, woven',
      '6105',
      null,
      'M',
      'Beige',
      1799.5,
      '0012345678901',
    ],
  ];
  await upload.setInputFiles(workbook(rows));
  const req = page.waitForRequest(
    (r) => r.postData()?.includes('importItems') === true,
  );
  await page.getByRole('button', { name: 'Check 1 row' }).click();
  expect((await req).postData()).toContain('0012345678901');
  const save = page.getByRole('button', { name: /^Import 1 item/ });
  await expect(save).toBeVisible();
  await expect(upload).toHaveValue(/items\.xlsx$/);
  await page.screenshot({
    path: info.outputPath('workbook.png'),
    fullPage: true,
  });
  for (const [fault, msg] of [
    ['formula', 'Paste values'],
    ['multiple', 'one visible sheet'],
    ['hidden', 'hidden rows'],
  ] as const) {
    await upload.setInputFiles(workbook(rows, fault));
    await expect(page.getByText(msg, { exact: false }).first()).toBeVisible();
    await expect(save).toHaveCount(0);
  }
  await upload.setInputFiles({
    ...workbook(rows),
    buffer: Buffer.alloc(2 * 1024 * 1024 + 1),
  });
  await expect(page.getByText(/smaller than 2 MB/)).toBeVisible();
  await upload.setInputFiles({ ...workbook(rows), buffer: Buffer.from('bad') });
  await expect(page.getByText(/Cannot read this workbook/)).toBeVisible();
  await upload.setInputFiles({
    name: 'items.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'Style code,Style name,HSN,Size,Colour,MRP\nTWILL8,Twill,6105,L,Blue,1299',
    ),
  });
  await page.getByRole('button', { name: 'Check 1 row' }).click();
  await expect(save).toBeVisible();
  await page.getByLabel('Or paste cells from Excel').fill('different');
  await expect(upload).toHaveValue('');
  await expect(save).toHaveCount(0);

  // One item list: shop items from billing and labels come in once.
  const shopItems = page.getByRole('region', { name: 'Bring in shop items' });
  await shopItems.getByRole('button', { name: 'Check shop items' }).click();
  await expect(
    shopItems.getByText(/Enter the HSN code to use for items/),
  ).toBeVisible();
  await shopItems.getByLabel('HSN code for items that have none').fill('7117');
  await shopItems.getByRole('button', { name: 'Check shop items' }).click();
  // Two shop items share a cell: that style waits; the pearl drop comes in.
  await expect(
    shopItems.getByText(/Items with problems are skipped/),
  ).toBeVisible();
  await expect(
    shopItems.getByRole('cell', { name: 'Kundan Choker' }).first(),
  ).toBeVisible();
  const bring = shopItems.getByRole('button', {
    name: 'Bring in 1 and link 0',
  });
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.screenshot({
    path: info.outputPath('shop-items.png'),
    fullPage: true,
  });
  await bring.click();
  await expect(
    shopItems.getByText(
      'Items brought in: 1. Linked to items already here: 0. Still to bring in: 2.',
    ),
  ).toBeVisible();
});

test('management dashboard: compare, drill down, export, recover and switch languages', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  // Owners land on Home: today's figures in plain words, and what waits.
  await expect(
    page.getByRole('button', { name: 'Dashboard', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  const home = page.getByRole('region', { name: "Today's business" });
  await expect(home.getByText('₹1,23,456.00')).toBeVisible();
  await expect(
    home.getByText(/14 bills · 1 returns · \+23% vs yesterday/),
  ).toBeVisible();
  await expect(home.getByText('₹2,34,000.00')).toBeVisible();
  await home.getByRole('button', { name: 'Review' }).click();
  await expect(
    page.getByRole('button', { name: 'Purchasing', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  const dash = page.getByRole('region', {
    name: 'Management dashboard',
    exact: true,
  });
  const apply = dash.getByRole('button', { name: 'Update', exact: true });
  await expect(
    dash.getByText('₹6,70,000.00', { exact: true }).first(),
  ).toBeVisible();
  // Plain facts first; an AI note only when asked for.
  const brief = dash.getByRole('region', { name: 'What changed' });
  const netSales = (
    await page.locator('.tdCards > div').first().locator('strong').innerText()
  ).replace(/\.00$/, '');
  await expect(brief.getByRole('list')).toContainText('Sales were ' + netSales);
  await expect(brief.getByText('Needs a look').first()).toBeVisible();
  await expect(brief.getByText(/Written by AI/)).toHaveCount(0);
  await brief.getByRole('button', { name: 'Write a summary with AI' }).click();
  await expect(brief.locator('.tdBriefNote')).toContainText(
    'Sales were ' + netSales,
  );
  await expect(brief.locator('.tdBriefNote')).toContainText(
    '1 sale from the website',
  );
  await expect(
    brief.getByText(/Written by AI from the points below/),
  ).toBeVisible();
  await dash.getByLabel('Legal entity').selectOption({ label: 'MH' });
  await dash
    .getByRole('combobox', { name: 'Period', exact: true })
    .selectOption('custom');
  const from = dash.getByLabel('From', { exact: true });
  const to = dash.getByLabel('To', { exact: true });
  await from.fill('2026-12-01');
  await to.fill('2026-12-14');
  await apply.click();
  await expect(
    dash.getByText('₹1,00,000.00', { exact: true }).first(),
  ).toBeVisible();
  await expect(dash.getByText('Bhiwandi Warehouse')).toBeVisible();
  await dash.getByRole('button', { name: 'Over 90 days', exact: true }).click();
  await expect(
    dash
      .getByRole('region', { name: 'Location performance' })
      .locator('tbody tr')
      .last(),
  ).toContainText('MUM1');
  const ranking = dash.getByRole('region', { name: 'Location performance' });
  expect(
    await ranking.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await dash.getByText('Daily figures', { exact: true }).click();
  await expect(
    dash.getByRole('cell', { name: '2026-12-14', exact: true }),
  ).toBeVisible();
  await dash.getByText('Daily figures', { exact: true }).click();
  const downloaded = page.waitForEvent('download');
  await dash.getByRole('button', { name: 'Export CSV' }).click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe(
    'dashboard-MH-2026-12-01-2026-12-14.csv',
  );
  const csv = await readFile(await file.path(), 'utf8');
  expect(csv).toContain('670000.00');
  expect(csv).toContain('2026-12-14,72600.00');
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await dash.screenshot({ path: info.outputPath('dashboard.png') });
  await from.fill('2026-12-15');
  await expect(dash.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await apply.click();
  await expect(dash.getByRole('alert')).toBeVisible();
  await from.fill('2021-01-01');
  await to.fill('2021-01-31');
  await apply.click();
  await expect(
    dash.getByText('Could not load the dashboard. Please try again.'),
  ).toBeVisible();
  await from.fill('2020-01-01');
  await to.fill('2020-01-31');
  await apply.click();
  await expect(dash.getByText('No activity for this selection.')).toBeVisible();
  await dash
    .getByRole('combobox', { name: 'Period', exact: true })
    .selectOption('week');
  await apply.click();
  await expect(dash.getByRole('button', { name: 'Export CSV' })).toBeVisible();
  await page.goto('/hi/erp?shop=' + shop);
  await page.getByRole('button', { name: 'डैशबोर्ड', exact: true }).click();
  const hi = page.getByRole('region', { name: 'प्रबंधन डैशबोर्ड', exact: true });
  await expect(
    hi.getByText('₹6,70,000.00', { exact: true }).first(),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await hi.screenshot({ path: info.outputPath('dashboard-hi.png') });
});

test('purchase planning: lead time, rates, store scope and CSV', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  const open = async (hi = false) => {
    await page.goto((hi ? '/hi' : '') + '/erp?shop=' + shop);
    const name = hi ? 'खरीद योजना' : 'Purchase planning';
    await page.getByRole('button', { name, exact: true }).click();
    const plan = page.getByRole('region', { name, exact: true });
    await plan.getByLabel(hi ? 'डिलीवरी के दिन' : 'Lead time (days)').fill('7');
    await plan
      .getByRole('button', { name: hi ? 'सुझाव दिखाएँ' : 'Show suggestions' })
      .click();
    await expect(plan.getByText('₹5,400.00').first()).toBeVisible();
    return plan;
  };
  const plan = await open();
  await expect(
    plan.getByText('MH · Price needed', { exact: true }).first(),
  ).toBeVisible();
  await expect(plan.getByRole('region', { name: 'Stock cover' })).toContainText(
    'TEE101-M-BLACK',
  );
  for (const name of ['Stock cover', 'Restock suggestions', 'Idle stock']) {
    const table = plan.getByRole('region', { name, exact: true });
    expect(
      await table.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
  }
  const quote = plan.getByText('Compare rates');
  await quote.click();
  await expect(plan.getByText('Western Mills', { exact: false })).toBeVisible();
  await quote.click();
  const downloading = page.waitForEvent('download');
  await plan.getByRole('button', { name: 'Export purchase plan' }).click();
  const file = await downloading;
  const content = await readFile(await file.path(), 'utf8');
  expect(content).toContain('TEE101-M-BLACK,PCS,18.000,300.00,5400.00');
  expect(content).toContain('TEE101-L-BLACK');
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await plan.screenshot({ path: info.outputPath('purchase-plan.png') });
  await plan
    .getByRole('combobox', { name: 'Store', exact: true })
    .selectOption({ label: 'MUM1 · Andheri West' });
  await expect(
    plan.getByRole('button', { name: 'Export purchase plan' }),
  ).toHaveCount(0);
  await plan.getByRole('button', { name: 'Show suggestions' }).click();
  await expect(plan.getByText('₹5,400.00').first()).toBeVisible();
  await expect(
    plan.getByText('MH · Price needed', { exact: true }),
  ).toHaveCount(0);
  await plan.getByLabel('Sales history (days)').fill('365');
  await plan.getByRole('button', { name: 'Show suggestions' }).click();
  await plan.getByRole('button', { name: 'Next', exact: true }).click();
  const cover = plan.getByRole('region', { name: 'Stock cover' });
  await expect(cover).toContainText('SEASON-49');
  await plan.getByRole('searchbox').fill('season-03');
  await expect(cover).toContainText('SEASON-03');
  await expect(cover).not.toContainText('SEASON-49');
  await expect(
    plan.getByRole('button', { name: 'Export purchase plan' }),
  ).toHaveCount(0);
  await plan.getByLabel('Lead time (days)').fill('91');
  await expect(
    plan.getByRole('button', { name: 'Show suggestions' }),
  ).toBeDisabled();
  const hindi = await open(true);
  await hindi.screenshot({ path: info.outputPath('purchase-plan-hi.png') });
});

test('card and UPI payouts: enter, match and cancel', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page.getByRole('button', { name: 'Finance', exact: true }).click();
  await page.getByRole('button', { name: 'Switch on finance' }).click();
  await page
    .getByRole('button', { name: 'Bank & year end', exact: true })
    .click();
  const card = page.locator('section', {
    has: page.getByRole('heading', { name: 'Card and UPI payouts' }),
  });
  await card.getByRole('button', { name: 'Check takings' }).click();
  const takings = card.getByRole('region', {
    name: 'Takings against payouts',
  });
  await expect(takings.getByText('Overdue')).toBeVisible();
  await card.getByText('Enter a payout').click();
  await card.getByLabel('Provider', { exact: true }).fill('Pine Labs');
  const ref = 'UTR' + Date.now();
  await card.getByLabel('Payout reference (UTR)').fill(ref);
  await card
    .getByLabel(/^Paste from the report/)
    .fill('2026-12-18,upi,3497.00,0,0');
  await expect(
    card.getByRole('group', { name: 'Day 1' }).getByLabel('Amount (₹)'),
  ).toHaveValue('3497.00');
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await card.getByRole('button', { name: 'Save payout of ₹3,497.00' }).click();
  await expect(
    card.getByText(/^Saved: ₹3,497.00 to the bank, charge 0.00%/),
  ).toBeVisible();
  await expect(takings.getByText('Paid in full')).toBeVisible();
  const payouts = card.getByRole('region', { name: 'Payouts entered' });
  await expect(payouts.getByText(ref)).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.screenshot({
    path: info.outputPath('payouts.png'),
    fullPage: true,
  });
  const row = payouts.getByRole('row', { name: new RegExp(ref) });
  await row.getByRole('button', { name: 'Cancel', exact: true }).click();
  await row.getByLabel('Reason for cancelling').fill('entered twice');
  await row.getByRole('button', { name: 'Confirm cancel' }).click();
  await expect(card.getByText('Payout cancelled')).toBeVisible();
  await expect(takings.getByText('Overdue')).toBeVisible();
});

test('shopper privacy: notice, requests and retention', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  const card = page.locator('section', {
    has: page.getByRole('heading', { name: 'Shopper privacy' }),
  });
  await expect(card.getByText(/^Not set up yet/)).toBeVisible();
  await card.getByText('Notice and contact').click();
  await card
    .getByLabel('Who answers requests (name with email or phone)')
    .fill('Asha, privacy@kurtaghar.example');
  await card
    .getByRole('combobox', { name: 'Erase shoppers not seen for' })
    .selectOption({ label: '2 years' });
  await card.getByRole('button', { name: 'Save privacy settings' }).click();
  await expect(card.getByText('Privacy settings saved')).toBeVisible();
  await expect(card.getByText(/^Not set up yet/)).toBeHidden();

  await card.getByText('Log a request').click();
  await card.getByLabel('Shopper mobile').fill('9876543210');
  await card
    .getByRole('combobox', { name: 'They want to' })
    .selectOption({ label: 'Erase their data' });
  await card.getByLabel('Received on').fill('2026-12-01');
  await card.getByRole('button', { name: 'Log request' }).click();
  await expect(
    card.getByText('Request logged. Answer by 2027-03-01.'),
  ).toBeVisible();
  const requests = card.getByRole('region', { name: 'Shopper requests' });
  await expect(requests.getByText('2027-03-01')).toBeVisible();
  await requests.getByRole('button', { name: 'Close', exact: true }).click();
  await requests
    .getByLabel('What was done')
    .fill('Shopper asked at the counter');
  const erase = requests.getByRole('button', { name: 'Erase and close' });
  await expect(erase).toBeDisabled();
  await requests
    .getByLabel('Type the mobile number again to erase')
    .fill('9876543210');
  await erase.click();
  await expect(
    card.getByText('Shopper erased and request closed'),
  ).toBeVisible();
  await expect(card.getByText('No open requests.')).toBeVisible();

  await card.getByText('Erase shoppers who stayed away').click();
  await card.getByRole('button', { name: 'Check who is due' }).click();
  await expect(
    card.getByText(
      '2 shoppers not seen since 2024-12-20; 0 wait for an open request.',
    ),
  ).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.screenshot({
    path: info.outputPath('privacy.png'),
    fullPage: true,
  });
  await card.getByRole('button', { name: 'Erase 2 shoppers' }).click();
  await expect(card.getByText('2 shoppers erased')).toBeVisible();
});

test('data breach: tell the Board and shoppers, full report within 72 hours', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  const card = page.locator('section', {
    has: page.getByRole('heading', { name: 'Data breaches' }),
  });
  await expect(card.getByText('No open breaches.')).toBeVisible();
  await card.getByText('Record a breach').click();
  await card
    .getByLabel('What happened (how, how much, when and where)')
    .fill('A counter tablet with the shopper list was stolen at MUM1.');
  await card.getByLabel('Which personal data').fill('Mobile numbers and names');
  await card.getByLabel('Shoppers affected (if known)').fill('140');
  await card
    .getByLabel('What it may mean for shoppers')
    .fill('Shoppers may get calls from strangers.');
  await card
    .getByLabel('What you have done to limit it')
    .fill('Tablet locked and wiped remotely.');
  await card
    .getByLabel('What shoppers can do')
    .fill('Ignore calls asking for OTPs or payments.');
  await card.getByRole('button', { name: 'Record breach' }).click();
  await expect(
    card.getByText(/^Breach recorded\. Tell the Board/),
  ).toBeVisible();

  const breach = card.getByRole('article', {
    name: 'A counter tablet with the shopper list was stolen at MUM1.',
  });
  await expect(breach.getByText(/hours left\)/)).toBeVisible();
  await breach.getByRole('button', { name: 'I told the Board' }).click();
  await expect(card.getByText('Board told: recorded')).toBeVisible();
  await expect(breach.getByText(/^Board told /)).toBeVisible();
  await breach.getByLabel('Shoppers told', { exact: true }).fill('138');
  await breach.getByRole('button', { name: 'I told the shoppers' }).click();
  await expect(breach.getByText(/^138 shoppers told /)).toBeVisible();

  await breach.getByText('Message for shoppers').click();
  await expect(
    breach.getByRole('textbox', { name: 'Message for shoppers' }),
  ).toHaveValue(/What you can do: Ignore calls asking for OTPs or payments\./);
  await breach.getByText('Full report for the Board').click();
  const send = breach.getByRole('button', { name: 'I sent the full report' });
  await expect(send).toBeDisabled();
  await breach
    .getByLabel('What caused it')
    .fill('The tablet was left unlocked at the counter.');
  await breach
    .getByLabel('What stops it happening again')
    .fill('Screen lock after one minute; shopper list off tablets.');
  await expect(
    breach.getByRole('textbox', { name: 'Report text' }),
  ).toHaveValue(/Cause: The tablet was left unlocked at the counter\./);
  await send.click();
  await expect(card.getByText('Full report: recorded')).toBeVisible();
  await expect(breach.getByText('Reported', { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.screenshot({
    path: info.outputPath('breach.png'),
    fullPage: true,
  });
  await breach
    .getByLabel('Outcome', { exact: true })
    .fill('Board acknowledged the report.');
  await breach.getByRole('button', { name: 'Close breach' }).click();
  await expect(card.getByText('Breach closed')).toBeVisible();
  await expect(card.getByText('No open breaches.')).toBeVisible();
});

test('salespeople: keep the list and see what each one sold', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page
    .getByRole('button', { name: 'Stores & warehouses', exact: true })
    .click();
  const card = page.locator('section', {
    has: page.getByRole('heading', { name: 'Salespeople' }),
  });
  await expect(card.getByText('Ravi Kumar')).toBeVisible();
  await card.getByLabel('Code').fill('an 1');
  await expect(card.getByLabel('Code')).toHaveValue('AN1');
  await card.getByLabel('Name').fill('Anita Rao');
  await card.getByRole('button', { name: 'Add salesperson' }).click();
  await expect(card.getByText('Salesperson added')).toBeVisible();
  await expect(card.getByText('Anita Rao')).toBeVisible();
  await card.getByLabel('Code').fill('RK');
  await card.getByLabel('Name').fill('Someone Else');
  await card.getByRole('button', { name: 'Add salesperson' }).click();
  await expect(card.getByText('This code is already used.')).toBeVisible();
  await card.getByRole('button', { name: 'Mark AN1 as left' }).click();
  await expect(
    card.getByRole('button', { name: 'Bring back AN1' }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  const report = page.locator('section', {
    has: page.getByRole('heading', { name: 'Sales by salesperson' }),
  });
  await report.getByRole('button', { name: 'Show sales' }).click();
  const table = report.getByRole('region', { name: 'Sales by salesperson' });
  await expect(
    table.getByRole('row', { name: /RK · Ravi Kumar/ }),
  ).toContainText('₹2,490.00');
  await expect(
    table.getByRole('row', { name: /No salesperson/ }),
  ).toContainText('₹495.00');
  await report.getByLabel('Start date').fill('2026-12-31');
  await report.getByLabel('End date').fill('2026-12-01');
  await report.getByRole('button', { name: 'Show sales' }).click();
  await expect(
    report.getByText('The end date is before the start date.'),
  ).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .include('main')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.screenshot({
    path: info.outputPath('salespeople.png'),
    fullPage: true,
  });
});

test('connections: paste keys, test them and never see them again', async ({
  page,
}) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page
    .getByRole('button', { name: 'Stores & warehouses', exact: true })
    .click();
  const card = page.locator('section', {
    has: page.getByRole('heading', { name: 'Connections', exact: true }),
  });
  const razorpay = card.getByRole('group', { name: 'Razorpay' });
  await expect(razorpay.getByText('Not connected')).toBeVisible();
  await razorpay.getByRole('button', { name: 'Connect' }).click();
  const keys = razorpay.getByRole('form', { name: 'Razorpay keys' });
  await keys.getByLabel('Key ID').fill('rzp_test_ABCDEF1234');
  await keys.getByLabel('Key secret').fill('wrong-secret');
  await expect(keys.getByLabel('Key secret')).toHaveAttribute(
    'type',
    'password',
  );
  await keys.getByRole('button', { name: 'Save and test' }).click();
  await expect(razorpay.getByRole('status')).toHaveText(
    'The service refused these keys. Check them and save again.',
  );
  await keys.getByLabel('Key secret').fill('right-secret');
  await keys.getByRole('button', { name: 'Save and test' }).click();
  await expect(razorpay.getByRole('status')).toHaveText('Connected and tested');
  await expect(razorpay.getByText('Connected · rzp_test_…1234')).toBeVisible();
  await expect(card.getByText('right-secret')).toHaveCount(0);
  await razorpay.getByRole('button', { name: 'Test again' }).click();
  await expect(razorpay.getByRole('status')).toHaveText('Connected and tested');
  page.once('dialog', (d) => void d.accept());
  await razorpay.getByRole('button', { name: 'Remove' }).click();
  await expect(razorpay.getByText('Not connected')).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .include('main')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
});

test("payment links: make one with the shop's Razorpay and book the receipt", async ({
  page,
}) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page.getByRole('button', { name: 'Finance', exact: true }).click();
  await page.getByRole('button', { name: 'Switch on finance' }).click();
  await page
    .getByRole('button', { name: 'Sales & distribution', exact: true })
    .click();
  await page.getByRole('button', { name: 'Invoices & credit notes' }).click();
  await page
    .getByRole('button', { name: 'Payment link', exact: true })
    .first()
    .click();
  const card = page.getByRole('region', { name: /^Payment link for / });
  await expect(card.getByLabel('Paid into')).toHaveValue(/7777/);
  await card.getByRole('button', { name: 'Make payment link' }).click();
  await expect(card.getByRole('status')).toHaveText(
    'Connect Razorpay first, on Setup › Stores & warehouses › Connections.',
  );

  await page
    .getByRole('button', { name: 'Stores & warehouses', exact: true })
    .click();
  const razorpay = page.getByRole('group', { name: 'Razorpay' });
  await razorpay.getByRole('button', { name: 'Connect' }).click();
  const keys = razorpay.getByRole('form', { name: 'Razorpay keys' });
  await keys.getByLabel('Key ID').fill('rzp_test_ABCDEF1234');
  await keys.getByLabel('Key secret').fill('right-secret');
  await keys.getByRole('button', { name: 'Save and test' }).click();
  await expect(razorpay.getByRole('status')).toHaveText('Connected and tested');

  await page
    .getByRole('button', { name: 'Sales & distribution', exact: true })
    .click();
  await page.getByRole('button', { name: 'Invoices & credit notes' }).click();
  await page
    .getByRole('button', { name: 'Payment link', exact: true })
    .first()
    .click();
  await card.getByRole('button', { name: 'Make payment link' }).click();
  await expect(card.getByRole('status')).toHaveText(
    'Link made. Copy it and send it to the customer.',
  );
  await expect(card.getByLabel('Link')).toHaveValue(
    'https://rzp.io/rzp/AbCd1234',
  );
  await expect(card.getByText('Waiting for payment')).toBeVisible();
  await card.getByRole('button', { name: 'Check payment' }).click();
  await expect(card.getByRole('status')).toHaveText('Not paid yet.');
  await card.getByRole('button', { name: 'Check payment' }).click();
  await expect(card.getByRole('status')).toHaveText(
    'Paid. Receipt RC/00006 is in the books.',
  );
  await expect(card.getByText('Paid, receipt RC/00006')).toBeVisible();
  await expect(
    card.getByRole('button', { name: 'Make payment link' }),
  ).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .include('main')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
});

test("WhatsApp: send a GST invoice from the shop's own number", async ({
  page,
}) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page
    .getByRole('button', { name: 'Sales & distribution', exact: true })
    .click();
  await page.getByRole('button', { name: 'Invoices & credit notes' }).click();
  await page.getByRole('button', { name: 'Send on WhatsApp' }).first().click();
  await expect(page.getByText('Connect WhatsApp first').first()).toBeVisible();

  await page
    .getByRole('button', { name: 'Stores & warehouses', exact: true })
    .click();
  const whatsapp = page.getByRole('group', { name: 'WhatsApp' });
  await whatsapp.getByRole('button', { name: 'Connect' }).click();
  const keys = whatsapp.getByRole('form', { name: 'WhatsApp keys' });
  await expect(keys.getByLabel('Bill message template')).toHaveAttribute(
    'placeholder',
    'bill_ready',
  );
  await keys.getByLabel('Phone number ID').fill('123456789012345');
  await keys.getByLabel('Access token').fill('EAAG' + 'x'.repeat(40));
  await keys.getByRole('button', { name: 'Save and test' }).click();
  await expect(whatsapp.getByRole('status')).toHaveText('Connected and tested');

  await page
    .getByRole('button', { name: 'Sales & distribution', exact: true })
    .click();
  await page.getByRole('button', { name: 'Invoices & credit notes' }).click();
  await page.getByRole('button', { name: 'Send on WhatsApp' }).first().click();
  await expect(page.getByText('Sent on WhatsApp to …3210')).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .include('main')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
});

test("Shiprocket: book a challan with the shop's own account and track it", async ({
  page,
}) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  const toInvoices = async () => {
    await page
      .getByRole('button', { name: 'Sales & distribution', exact: true })
      .click();
    await page.getByRole('button', { name: 'Invoices & credit notes' }).click();
    await page
      .getByRole('button', { name: 'Ship', exact: true })
      .first()
      .click();
  };
  const fill = async () => {
    const parcel = page.getByRole('form', { name: 'Parcel details' });
    await parcel.getByLabel('Weight (grams)').fill('800');
    await parcel.getByLabel('Length (cm)').fill('30');
    await parcel.getByLabel('Breadth (cm)').fill('20');
    await parcel.getByLabel('Height (cm)').fill('10');
    await parcel.getByRole('button', { name: 'Book with Shiprocket' }).click();
  };
  await toInvoices();
  const panel = page.getByRole('group', { name: 'Shipping DC/00011' });
  await fill();
  await expect(panel.getByRole('status')).toHaveText(
    'Connect Shiprocket first, on Setup › Stores & warehouses › Connections.',
  );

  await page
    .getByRole('button', { name: 'Stores & warehouses', exact: true })
    .click();
  const shiprocket = page.getByRole('group', { name: 'Shiprocket' });
  await shiprocket.getByRole('button', { name: 'Connect' }).click();
  const keys = shiprocket.getByRole('form', { name: 'Shiprocket keys' });
  await expect(keys.getByLabel('Pickup address name')).toHaveAttribute(
    'placeholder',
    'Primary',
  );
  await keys.getByLabel('API user email').fill('api@example.com');
  await keys.getByLabel('API user password').fill('secret-pass');
  await keys.getByRole('button', { name: 'Save and test' }).click();
  await expect(shiprocket.getByRole('status')).toHaveText(
    'Connected and tested',
  );

  await toInvoices();
  await fill();
  await expect(panel.getByRole('status')).toHaveText(
    'Booked with Delhivery, AWB AWB77001. Pickup requested.',
  );
  await expect(panel.getByText(/Booked, waiting for pickup/)).toBeVisible();
  await panel.getByRole('button', { name: 'Check status' }).click();
  await expect(panel.getByText(/On the way/)).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .include('main')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
});

test('sales from other counters: pick where each one lands and record a waiting order', async ({
  page,
}) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page
    .getByRole('button', { name: 'Stores & warehouses', exact: true })
    .click();
  const card = page.getByRole('region', { name: 'Sales from other counters' });
  await expect(card.getByText('0 recorded, 1 waiting.')).toBeVisible();
  const waiting = card.getByRole('list', { name: 'Sales not recorded' });
  await expect(waiting.getByText('CM/26-27/Website/0007')).toBeVisible();
  await expect(
    waiting.getByText(/An item on this order is not in the ERP yet/),
  ).toBeVisible();
  // A return without its bill can't be retried: it is listed to do by hand.
  const byHand = card.getByRole('list', { name: 'Record these by hand' });
  await expect(
    byHand.getByText('Credit note OR/26-27/Main/0002'),
  ).toBeVisible();
  await expect(byHand.getByRole('button')).toHaveCount(0);
  await waiting.getByRole('button', { name: 'Try again' }).click();
  await expect(card.getByRole('status')).toHaveText(
    'Website sales are switched off. Switch them on above.',
  );
  const setting = card.getByRole('form', { name: 'Website sales setting' });
  // Only places that hold stock are offered.
  await expect(
    setting.getByRole('option', { name: 'NSK1 · Nashik Franchise' }),
  ).toHaveCount(0);
  await setting
    .getByLabel('Store or warehouse')
    .selectOption({ label: 'WH1 · Bhiwandi Warehouse' });
  await setting.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByRole('status')).toHaveText('Saved.');
  const counter = card.getByRole('form', {
    name: 'Billing counter sales setting',
  });
  await counter
    .getByLabel('Store or warehouse')
    .selectOption({ label: 'MUM1 · Andheri West' });
  await counter.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByRole('status')).toHaveText('Saved.');
  await expect(counter.getByLabel('Store or warehouse')).toHaveValue(
    '22222222-2222-4222-8222-222222222222',
  );
  await waiting.getByRole('button', { name: 'Try again' }).click();
  await expect(card.getByRole('status')).toHaveText('Recorded.');
  await expect(card.getByText('1 recorded, 0 waiting.')).toBeVisible();
  await card.getByText('Recently recorded').click();
  await expect(
    card.getByText('WB/0001 · CM/26-27/Website/0007 · ₹1,899'),
  ).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .include('main')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
});

test('bins: put stock away, move it and pick it out', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page.getByRole('button', { name: 'Stock', exact: true }).click();
  const card = page.locator('section', {
    has: page.getByRole('heading', { name: 'Bins', exact: true }),
  });
  await expect(card.getByText('No bins here yet.')).toBeVisible();
  await card.getByLabel('Bin code').fill('a-01');
  await expect(card.getByLabel('Bin code')).toHaveValue('A-01');
  await card.getByLabel('Zone (optional)').fill('Rack A');
  await card.getByRole('button', { name: 'Add bin' }).click();
  await expect(card.getByText('Bin added')).toBeVisible();
  await card.getByLabel('Bin code').fill('A-01');
  await card.getByRole('button', { name: 'Add bin' }).click();
  await expect(
    card.getByText('This bin code is already used here.'),
  ).toBeVisible();

  const move = async (from: string, to: string, qty: string) => {
    // By role: a label's text also takes in the options of the dropdown it wraps.
    await card
      .getByRole('combobox', { name: 'Item', exact: true })
      .selectOption({
        label: 'TEE101-M-BLACK',
      });
    await card
      .getByRole('combobox', { name: 'From', exact: true })
      .selectOption({ label: from });
    await card
      .getByRole('combobox', { name: 'To', exact: true })
      .selectOption({ label: to });
    await card.getByLabel('Pieces', { exact: true }).fill(qty);
    await card.getByRole('button', { name: 'Move', exact: true }).click();
  };
  await move('Not in a bin (12)', 'A-01', '20');
  await expect(
    card.getByText('Not that many pieces are waiting to be put away.'),
  ).toBeVisible();
  await move('Not in a bin (12)', 'A-01', '3');
  await expect(card.getByText('Stock moved')).toBeVisible();
  const where = card.getByRole('region', { name: 'Stock by bin' });
  await expect(
    where.getByRole('row', { name: /TEE101-M-BLACK/ }),
  ).toContainText('A-01: 3');
  await card.getByRole('button', { name: 'Switch off bin A-01' }).click();
  await expect(
    card.getByText('Empty the bin before switching it off.'),
  ).toBeVisible();
  await move('A-01 (3)', 'Pick out of the bin', '3');
  await expect(card.getByText('Stock moved')).toBeVisible();
  await card.getByRole('button', { name: 'Switch off bin A-01' }).click();
  await expect(
    card.getByRole('button', { name: 'Switch on bin A-01' }),
  ).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .include('main')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.screenshot({ path: info.outputPath('bins.png'), fullPage: true });
});

test('team workspace: read a mention, add a task about an item and mark it done', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  // The tab shows the waiting note from any screen.
  await expect(
    page.getByRole('button', { name: 'Team 1 new', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Team 1 new', exact: true }).click();
  const space = page.getByRole('region', { name: 'Team workspace' });
  await expect(
    space.getByText('Customer asked for a GST copy of this bill.'),
  ).toBeVisible();
  await expect(space.getByText('New', { exact: true })).toBeVisible();
  await expect(space.getByRole('button', { name: 'For me (1)' })).toBeVisible();
  await space.getByRole('radio', { name: 'Task' }).check();
  await space.getByLabel('Message').fill('Count the TEE stock before Friday.');
  await space.getByLabel('About').selectOption({ label: 'Item' });
  await space.getByLabel('Number or code').fill('NOPE');
  await space.getByLabel('Assign to').selectOption({ label: 'Asha' });
  await space.getByLabel('Due').fill('2026-12-27');
  await space.getByRole('button', { name: 'Add task' }).click();
  await expect(space.getByRole('alert')).toHaveText(
    'No document with that number or code was found.',
  );
  await space.getByLabel('Number or code').fill('TEE');
  await space.getByRole('button', { name: 'Add task' }).click();
  const task = space
    .getByRole('listitem')
    .filter({ hasText: 'Count the TEE stock before Friday.' });
  await expect(task).toContainText('Assigned to Asha');
  await expect(task).toContainText('Due 2026-12-27');
  await expect(space.getByText('New', { exact: true })).toHaveCount(0);
  await task.getByRole('button', { name: 'Mark done' }).click();
  await expect(task).toContainText('Done by You');
  await space.getByRole('button', { name: 'Open tasks' }).click();
  await expect(task).toHaveCount(0);
  await space.getByRole('button', { name: 'Everything' }).click();
  await space.getByRole('button', { name: 'Bill MB/00001' }).click();
  await expect(space.getByRole('listitem')).toHaveCount(1);
  await space.getByRole('button', { name: 'Show all' }).click();
  await expect(space.getByRole('listitem')).toHaveCount(2);
  expect(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  await space.screenshot({ path: info.outputPath('workspace.png') });
});

test('team notes on an item: read none, add one and tell a teammate', async ({
  page,
}) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page.getByRole('button', { name: 'Items', exact: true }).click();
  await page.getByRole('button', { name: /TEE101 Crew Neck Tee/ }).click();
  const notes = page.getByRole('region', { name: 'Team notes on TEE101' });
  await expect(notes.getByText('No notes yet.')).toBeVisible();
  await notes.getByLabel('Add a note').fill('Restock the black tees in M.');
  await notes.getByRole('checkbox', { name: 'Asha' }).check();
  await notes.getByRole('button', { name: 'Save note' }).click();
  await expect(notes.getByText('Restock the black tees in M.')).toBeVisible();
  await expect(notes.getByLabel('Add a note')).toHaveValue('');
  // The note also shows in the team workspace, linked to the item.
  await page.getByRole('button', { name: /^Team/ }).click();
  await expect(
    page
      .getByRole('region', { name: 'Team workspace' })
      .getByRole('button', { name: 'Item TEE101' }),
  ).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
});

test('WhatsApp chats: read a customer message and reply in the 24-hour window', async ({
  page,
}, info) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  await page
    .getByRole('button', { name: 'WhatsApp chats', exact: true })
    .click();
  const chats = page.locator('section', {
    has: page.getByRole('heading', { name: 'WhatsApp chats', exact: true }),
  });
  await chats.getByRole('button', { name: /Asha/ }).click();
  await expect(
    chats.getByText('Is the red kurta there in M?').last(),
  ).toBeVisible();
  await chats
    .getByLabel('Reply')
    .fill('Yes, M is in stock. Shall I keep one for you?');
  await chats.getByRole('button', { name: 'Send' }).click();
  await expect(chats.getByRole('status')).toHaveText(
    'Connect WhatsApp first, on Setup › Stores & warehouses › Connections.',
  );

  await page
    .getByRole('button', { name: 'Stores & warehouses', exact: true })
    .click();
  const whatsapp = page.getByRole('group', { name: 'WhatsApp' });
  await whatsapp.getByRole('button', { name: 'Connect' }).click();
  const keys = whatsapp.getByRole('form', { name: 'WhatsApp keys' });
  await keys.getByLabel('Phone number ID').fill('123456789012345');
  await keys.getByLabel('Access token').fill('EAAG' + 'x'.repeat(40));
  await keys.getByRole('button', { name: 'Save and test' }).click();
  await expect(whatsapp.getByRole('status')).toHaveText('Connected and tested');

  await page
    .getByRole('button', { name: 'WhatsApp chats', exact: true })
    .click();
  await chats.getByRole('button', { name: /Asha/ }).click();
  await chats
    .getByLabel('Reply')
    .fill('Yes, M is in stock. Shall I keep one for you?');
  await chats.getByRole('button', { name: 'Send' }).click();
  await expect(
    chats.getByText('Yes, M is in stock. Shall I keep one for you?').last(),
  ).toBeVisible();
  await expect(chats.getByLabel('Reply')).toHaveValue('');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  const editor = chats.getByLabel('Reply');
  expect(
    await editor.evaluate(
      (node) =>
        node.clientWidth / (node.closest('form')?.clientWidth ?? Infinity),
    ),
  ).toBeGreaterThan(0.9);
  await chats.evaluate((node) =>
    node.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  await chats.screenshot({ path: info.outputPath('whatsapp-inbox.png') });
});

test('WhatsApp chats keep drafts and late messages with the intended customer', async ({
  page,
}) => {
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  const one = '01938e2a-0000-7000-8000-0000000c4a75';
  const two = '01938e2a-0000-7000-8000-0000000c4a76';
  const lastAt = new Date().toISOString();
  const openUntil = new Date(Date.now() + 3600000).toISOString();
  let release = () => {};
  let started = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requested = new Promise<void>((resolve) => {
    started = resolve;
  });
  let first = true;
  await page.route('**/api/me/erp/' + shop, async (route) => {
    const req = route.request().postDataJSON() as {
      action: string;
      chat?: string;
    };
    if (req.action === 'chats')
      return route.fulfill({
        json: {
          chats: [
            {
              id: one,
              name: 'Kavya',
              waId: '919000000001',
              lastAt,
              openUntil,
              unread: 0,
              preview: 'A private order',
            },
            {
              id: two,
              name: 'Rohit',
              waId: '919000000002',
              lastAt,
              openUntil,
              unread: 0,
              preview: 'A different order',
            },
          ],
        },
      });
    if (req.action === 'chatSeen')
      return route.fulfill({ json: { id: req.chat } });
    if (req.action !== 'chatMessages') return route.continue();
    if (req.chat === one && first) {
      first = false;
      started();
      await held;
    }
    return route.fulfill({
      json: {
        messages: [
          {
            id: req.chat,
            direction: 'in',
            kind: 'text',
            body:
              req.chat === one
                ? 'Kavya private message'
                : 'Rohit private message',
            status: 'received',
            sentAt: lastAt,
          },
        ],
      },
    });
  });
  await page.goto('/erp?shop=' + shop);
  await page
    .getByRole('button', { name: 'WhatsApp chats', exact: true })
    .click();
  const panel = page.locator('.erpChats');
  const reply = panel.getByLabel('Reply');
  const kavya = panel.getByRole('button', { name: /Kavya/ });
  const rohit = panel.getByRole('button', { name: /Rohit/ });
  await kavya.click();
  await requested;
  await reply.fill('Private draft for Kavya');
  await rohit.click();
  await expect(reply).toHaveValue('');
  await expect(panel.getByText('Rohit private message')).toBeVisible();
  const lateResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith('/api/me/erp/' + shop) &&
      r.request().postData()?.includes(one) === true &&
      r.request().postData()?.includes('chatMessages') === true,
  );
  release();
  await (await lateResponse).finished();
  await reply.fill('Only for Rohit');
  await expect(panel.getByText('Kavya private message')).toHaveCount(0);
  await expect(panel.getByText('Rohit private message')).toBeVisible();
  await kavya.click();
  await expect(reply).toHaveValue('Private draft for Kavya');
  await expect(panel.getByText('Kavya private message')).toBeVisible();
  await expect(panel.getByText('Rohit private message')).toHaveCount(0);
});

test('shop exports follow consent, staff selection and stock movement filters', async ({
  page,
}, info) => {
  test.setTimeout(150000);
  await signIn(page);
  await page.request.post('http://127.0.0.1:3101/test/erp', {
    headers: { 'x-playwright-fixture': '1' },
  });
  await page.goto('/erp?shop=' + shop);
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const jump = async (id: string, label: string) => {
    const links = page.locator('.erpSectionLinks');
    if (info.project.name === 'mobile')
      await links.getByRole('combobox').selectOption(id);
    else await links.getByRole('button', { name: label, exact: true }).click();
    const target = page.locator('#erp-panel-' + id);
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport();
    return target;
  };
  const download = async (control: ReturnType<typeof button>) => {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      control.click(),
    ]);
    const body = await readFile(await file.path(), 'utf8');
    expect(body).not.toMatch(/NaN|undefined/);
    return body;
  };
  await button('Reports').click();
  const people = await jump('customers', 'Customers');
  const customerCsv = people.getByRole('button', { name: 'Download CSV' });
  await button('Show customers').click();
  await expect(customerCsv).toBeVisible();
  await people.getByLabel('Only those who agreed to offers').check();
  await expect(customerCsv).toHaveCount(0);
  await button('Show customers').click();
  const recipients = await download(customerCsv);
  expect(recipients).toContain('Asha,4,1,5752');
  expect(recipients.trim().split('\n')).toHaveLength(2);
  await expect(people.locator('dd')).toHaveText(['1', '1', '0']);
  await people.screenshot({ path: info.outputPath('customers.png') });
  await people.getByRole('button', { name: '9876543210' }).click();
  await people.getByRole('button', { name: 'Record no to offers' }).click();
  await expect(
    people.getByText('Removed from customers who agreed to offers.'),
  ).toBeVisible();
  await expect(customerCsv).toHaveCount(0);
  await expect(people.getByText('Draft a follow-up')).toHaveCount(0);
  const staff = await jump('teamSales', 'Staff sales');
  await staff.getByRole('button', { name: 'Show sales' }).click();
  await staff
    .getByRole('combobox', { name: /^Salesperson\b/ })
    .selectOption({ index: 1 });
  const sales = await download(
    staff.getByRole('button', { name: 'Download CSV' }),
  );
  expect(sales).toContain('Ravi Kumar,3,5,1,2490.00');
  expect(sales).not.toContain('No salesperson');
  await staff.screenshot({ path: info.outputPath('staff.png') });
  await button('Stock').click();
  await jump('count', 'Count pieces');
  const book = await jump('ledger', 'Book & movements');
  await book.locator('button.erpRow').first().click();
  await expect(book.getByText('GR/00001')).toBeVisible();
  await book.getByLabel('Document or movement').fill('TR/00001');
  const exportPage = book.getByRole('button', { name: 'Export page CSV' });
  await expect(exportPage).toHaveCount(0);
  await book.getByLabel('From', { exact: true }).fill('2026-12-31');
  await book.getByLabel('To', { exact: true }).fill('2026-12-01');
  await book.getByRole('button', { name: 'Filter' }).click();
  await expect(book.getByRole('alert')).toContainText(
    'The end date is before the start date.',
  );
  await expect(exportPage).toHaveCount(0);
  await book.getByLabel('From', { exact: true }).fill('2026-12-01');
  await book.getByLabel('To', { exact: true }).fill('2026-12-31');
  await book.getByRole('button', { name: 'Filter' }).click();
  await expect(book.getByText('GR/00001')).toHaveCount(0);
  const stock = await download(
    book.getByRole('button', { name: 'Export page CSV' }),
  );
  expect(stock).toContain('TR/00001,transfer_out,0,30,30,-9300');
  expect(stock).not.toContain('GR/00001');
  await book.screenshot({ path: info.outputPath('movement.png') });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
