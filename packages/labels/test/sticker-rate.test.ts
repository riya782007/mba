import { ownPayload, parseLabel } from '@mba/scan';
import { expect, it } from 'vitest';

import { labelRate } from '../src/label-tspl';
import { blankProduct, toPaise } from '../src/products';
import { productForLabel } from '../src/purchase-labels';
it.each([1, 2550, 7500, 11501, 124550])(
  'keeps %i paise across visible text, QR and reprint',
  (rate) => {
    const product = productForLabel(
      { ...blankProduct(), item: 'Ring', code: 'EXAMPLE1', rate },
      6,
    );
    const qr = parseLabel(ownPayload(product));
    expect(toPaise(qr.rate ?? '0')).toBe(rate);
    expect(toPaise(labelRate(product.rate))).toBe(rate);
    expect(productForLabel(product, 1).rate).toBe(rate);
  },
);
