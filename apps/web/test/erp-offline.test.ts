import { describe, expect, it } from 'vitest';

import { isBusy, isNetworkError } from '../components/erp-offline';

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
