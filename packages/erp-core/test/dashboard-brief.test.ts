import { describe, expect, it } from 'vitest';

import {
  buildDashboard,
  dashboardPeriod,
  type DashboardSource,
} from '../src/dashboard';
import { briefFacts, keepsToFacts, rupees } from '../src/dashboard-brief';

const range = dashboardPeriod('2028-03-01', '2028-03-02');
const empty: DashboardSource = {
  daily: [],
  locations: [],
  stock: [],
  accounts: {},
  pending: false,
  deficits: false,
  negative: false,
};

describe('dashboard brief', () => {
  it('says plainly when nothing happened', () => {
    expect(briefFacts(buildDashboard(range, empty))).toEqual([
      expect.objectContaining({ key: 'quiet', tone: 'info' }),
    ]);
  });
  it('compares sales and margin, names the top store and flags what needs attention', () => {
    const d = buildDashboard(range, {
      ...empty,
      daily: [
        { date: '2028-02-28', sales: '10000000', cost: '6000000' },
        { date: '2028-03-01', sales: '9000000', cost: '6300000' },
        { date: '2028-03-02', sales: '3000000', cost: '2100000' },
      ],
      locations: [
        { code: 'MUM1', sales: '9000000', cost: '5800000' },
        { code: 'WEB1', sales: '3000000', cost: '3100000' },
      ],
      stock: [
        { code: 'MUM1', band: 0, value: '4000000' },
        { code: 'MUM1', band: 4, value: '2000000' },
      ],
      deficits: true,
    });
    const facts = briefFacts(d, { waiting: 2 });
    expect(facts.map((f) => [f.key, f.tone])).toEqual([
      ['sales', 'good'],
      ['margin', 'watch'],
      ['top', 'info'],
      ['loss', 'watch'],
      ['slow', 'watch'],
      ['deficits', 'watch'],
      ['waiting', 'watch'],
    ]);
    expect(facts[0]?.en).toBe(
      'Sales were ₹1,20,000, 20% up on ₹1,00,000 in the period before.',
    );
    expect(facts[1]?.en).toBe(
      'The margin was 30.0%, 10.0 points lower than before.',
    );
    expect(facts[2]?.en).toBe('MUM1 sold the most: ₹90,000, 75% of all sales.');
    expect(facts[3]?.en).toBe('Sold below cost at WEB1.');
    expect(facts[4]?.en).toContain('₹20,000 of stock, 33% of it');
    expect(facts[6]?.en).toContain('2 sales from the website');
    expect(facts.every((f) => f.hi.length > 0)).toBe(true);
  });
  it('accepts a summary only when its figures come from the facts', () => {
    const facts = briefFacts(
      buildDashboard(range, {
        ...empty,
        daily: [
          { date: '2028-02-28', sales: '10000000', cost: '6000000' },
          { date: '2028-03-01', sales: '12000000', cost: '7200000' },
        ],
        locations: [{ code: 'MUM1', sales: '12000000', cost: '7200000' }],
      }),
    );
    expect(
      keepsToFacts(
        'Sales rose 20% to ₹1,20,000. The margin held at 40.0%.',
        facts,
      ),
    ).toBe(true);
    expect(keepsToFacts('Sales rose 25% this month.', facts)).toBe(false);
    expect(keepsToFacts('बिक्री २५% बढ़ी।', facts)).toBe(false);
    expect(keepsToFacts('बिक्री २०% बढ़ी।', facts)).toBe(true);
    expect(rupees(-12345)).toBe('-₹123');
  });
});
