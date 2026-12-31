import { describe, expect, it } from 'vitest';

import {
  initialsOf,
  isBusy,
  isNetworkError,
  labelScan,
  searchItems,
} from '../components/erp-offline';

describe('offline counter resend', () => {
  it('keeps a bill waiting when the office asks the counter to slow down', () => {
    expect(isBusy({ status: 429, code: 'RATE_LIMITED' })).toBe(true);
    expect(isNetworkError({ status: 429 })).toBe(false);
  });

  it('sets a bill aside only for a real refusal', () => {
    expect(isBusy({ status: 409, code: 'PERIOD_LOCKED' })).toBe(false);
    expect(isBusy({ status: 500 })).toBe(false);
    expect(isBusy(new TypeError('fetch failed'))).toBe(false);
    expect(isBusy(null)).toBe(false);
  });
});

describe('shop labels at the ERP counter', () => {
  it('reads the code and pieces from each label the shop prints', () => {
    expect(labelScan('BOX:KND101G:12')).toEqual({
      code: 'KND101G',
      pieces: 12,
    });
    expect(labelScan('RJ2-KND101G-6-29900')).toEqual({
      code: 'KND101G',
      pieces: 6,
    });
    expect(labelScan('RJ1|KND101G|Choker|x|y|Gold|tk|299|1')).toEqual({
      code: 'KND101G',
      pieces: 1,
    });
    expect(labelScan('{"s":"knd101g","r":299,"q":2}')).toEqual({
      code: 'KND101G',
      pieces: 2,
    });
    expect(labelScan('https://shop.example.in/p/KND101G?qty=3')).toEqual({
      code: 'KND101G',
      pieces: 3,
    });
  });

  it('leaves plain codes, names and broken labels to the normal search', () => {
    expect(labelScan('TEE101-M-BLACK')).toBeNull();
    expect(labelScan('kundan')).toBeNull();
    expect(labelScan('{"r":299}')).toBeNull();
    expect(labelScan('{broken')).toBeNull();
    expect(labelScan('{"s":"A","q":-4}')).toBeNull();
    expect(labelScan('{"q":"6","r":36050,"s":"A"}')).toEqual({
      code: 'A',
      pieces: 6,
    });
    expect(labelScan('/p/%ZZ')).toBeNull();
    expect(labelScan('BOX:A:10000')).toBeNull();
  });
});

describe('counter search while offline', () => {
  it('finds an item by the first letters of its name', () => {
    expect(initialsOf('  Kundan Pendant-Set ')).toBe('kps');
    const items = [
      { id: '1', sku: 'KP-01', barcode: '111', name: 'Kundan Pendant' },
      { id: '2', sku: 'PM-02', barcode: '222', name: 'Pearl Mala' },
    ] as unknown as Parameters<typeof searchItems>[0];
    expect(searchItems(items, 'pm').map((i) => i.id)).toEqual(['2']);
    expect(searchItems(items, 'kp').map((i) => i.id)).toEqual(['1']);
  });
});
