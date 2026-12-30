import { describe, expect, it } from 'vitest';

import { initials } from '../components/billing/common';

describe('estimate initials', () => {
  it('takes the first letters and skips joining words and company suffixes', () => {
    expect(initials('Rungnna Jewellery & Co')).toBe('RJ');
    expect(initials('Demo Jewels')).toBe('DJ');
    expect(initials('Aggarwal Jewellers Pvt Ltd')).toBe('AJ');
    expect(initials('shree ganesh gold and silver house')).toBe('SGG');
  });
  it('keeps Hindi names and falls back to the name itself', () => {
    expect(initials('श्री गणेश')).toBe('शग');
    expect(initials('& Co')).toBe('& CO');
  });
});
