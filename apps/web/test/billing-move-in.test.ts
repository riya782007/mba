import { describe, expect, it } from 'vitest';

import {
  paiseOf,
  partyColumns,
  partyRows,
} from '../components/billing/move-in';
import { parseCsvRows } from '../components/catalogue/migration';

const read = (csv: string, fallback: 'customer' | 'supplier' = 'customer') => {
  const [head = [], ...rows] = parseCsvRows(csv);
  return partyRows(rows, partyColumns(head), fallback);
};

describe('moving parties in', () => {
  it('reads amounts with Dr and Cr', () => {
    expect(paiseOf('1,234.50 Dr')).toBe(123450);
    expect(paiseOf('₹ 500 Cr')).toBe(-50000);
    expect(paiseOf('250', 'Cr')).toBe(-25000);
    expect(paiseOf('-75.5')).toBe(-7550);
    expect(paiseOf('')).toBe(0);
  });
  it('reads a Vyapar party export with receivable and payable columns', () => {
    const { parties, problems } = read(
      'Name,Phone No.,Email,Address,GSTIN,Receivable Balance,Payable Balance\n' +
        'Ramesh Traders,+91 98765 43210,,Chandni Chowk,07AAAAA0000A1Z5,"1,200.00",0\n' +
        'Walk in,,,,,0,300\n',
    );
    expect(problems).toBe(0);
    expect(parties[0]).toEqual({
      type: 'customer',
      name: 'Ramesh Traders',
      phone: '9876543210',
      address: 'Chandni Chowk',
      state: '07',
      gstin: '07AAAAA0000A1Z5',
      code: '',
      opening: 120000,
    });
    expect(parties[1]?.opening).toBe(-30000);
  });
  it('reads a Busy list with alias, group and a Dr/Cr column', () => {
    const { parties } = read(
      'Name,Alias,Group,Op. Bal.,Dr/Cr,Mobile\n' +
        'Kalpesh Bangles,KP1,Sundry Creditors,5000,Cr,9811111111\n' +
        'Sita Devi,SD 2,Sundry Debtors,750,Dr,\n',
    );
    expect(parties.map((p) => [p.type, p.code, p.opening])).toEqual([
      ['supplier', 'KP1', 0],
      ['customer', 'SD-2', 75000],
    ]);
  });
  it('reads a Tally ledger list and leaves out rows it cannot trust', () => {
    const { parties, problems } = read(
      'Particulars\tUnder\tOpening Balance\tGSTIN/UIN\n' +
        'Mohan Stores\tSundry Debtors\t2,000.00 Dr\t\n' +
        '\tSundry Debtors\t100 Dr\t\n' +
        'Bad Gst\tSundry Debtors\t0\tNOTAGSTIN\n',
      'supplier',
    );
    expect(problems).toBe(2);
    expect(parties).toEqual([
      expect.objectContaining({
        type: 'customer',
        name: 'Mohan Stores',
        opening: 200000,
      }),
    ]);
  });
});

it('distinguishes a blank from an invalid balance and reads Hindi & Indian grouping', () => {
  expect(paiseOf('₹१,२३,४५६.७८ Cr')).toBe(-12345678);
  expect(paiseOf('(11.05)')).toBe(-1105);
  for (const s of ['3,00', '1.999', '2OO', '1)', '(12', '2 3'])
    expect(paiseOf(s)).toBeNaN();
  expect(paiseOf('200 Cr', 'Dr')).toBeNaN();
  expect(paiseOf('200', 'wrong')).toBeNaN();
  const result = read(
    'Name,Opening Balance,Group,Code\nA,0,Customer,S1\nB,5O,Customer,S2\nC,500,Bank Accounts,B1\nD,11,Customer,ALONGLONGCODE99\n',
  );
  expect(result.rejected).toEqual([3, 4, 5]);
  expect(result.parties).toHaveLength(1);
});
