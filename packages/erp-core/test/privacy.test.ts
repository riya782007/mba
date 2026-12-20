import { describe, expect, it } from 'vitest';

import {
  checkPrivacy,
  DEFAULT_NOTICE,
  dueForRetention,
  requestDueOn,
  requestState,
  retentionCutoff,
} from '../src/privacy';

describe('shopper privacy', () => {
  it('gives every request 90 days', () => {
    expect(requestDueOn('2026-12-20')).toBe('2027-03-20');
    expect(
      requestState({ receivedOn: '2026-12-20', status: 'open' }, '2026-12-21'),
    ).toEqual({ due: '2027-03-20', daysLeft: 89, state: 'open' });
    expect(
      requestState({ receivedOn: '2026-12-20', status: 'open' }, '2027-03-10')
        .state,
    ).toBe('due_soon');
    expect(
      requestState({ receivedOn: '2026-12-20', status: 'open' }, '2027-03-21'),
    ).toMatchObject({ daysLeft: -1, state: 'overdue' });
    expect(
      requestState({ receivedOn: '2026-01-01', status: 'done' }, '2027-03-21')
        .state,
    ).toBe('done');
    expect(
      requestState(
        { receivedOn: '2026-01-01', status: 'refused' },
        '2026-01-02',
      ).state,
    ).toBe('refused');
    expect(() => requestDueOn('20-12-2026')).toThrow('INVALID_DATE');
  });

  it('counts retention back in months', () => {
    expect(retentionCutoff('2026-12-20', 36)).toBe('2023-12-20');
    expect(retentionCutoff('2027-03-31', 1)).toBe('2027-02-28');
    expect(retentionCutoff('2028-03-31', 1)).toBe('2028-02-29');
    expect(retentionCutoff('2026-01-15', 13)).toBe('2024-12-15');
    expect(() => retentionCutoff('2026-01-15', 0)).toThrow('INVALID_MONTHS');
  });

  it('erases only shoppers gone past the cutoff with nothing pending', () => {
    expect(
      dueForRetention(
        [
          { phone: '9000000003', lastSeen: '2023-01-05', openRequest: false },
          { phone: '9000000001', lastSeen: '2023-12-20', openRequest: false },
          { phone: '9000000002', lastSeen: '2022-06-01', openRequest: true },
          { phone: '9000000004', lastSeen: '2023-01-05', openRequest: false },
          { phone: '9000000005', lastSeen: '2022-02-01', openRequest: false },
        ],
        '2023-12-20',
      ).map((s) => s.phone),
    ).toEqual(['9000000005', '9000000003', '9000000004']);
  });

  it('checks the notice, contact and retention', () => {
    const ok = {
      notice: '  ' + DEFAULT_NOTICE + ' ',
      contact: ' privacy@example.com ',
      retentionMonths: 36,
    };
    expect(checkPrivacy(ok)).toEqual({
      notice: DEFAULT_NOTICE,
      contact: 'privacy@example.com',
      retentionMonths: 36,
    });
    expect(checkPrivacy({ ...ok, retentionMonths: null }).retentionMonths).toBe(
      null,
    );
    expect(() => checkPrivacy({ ...ok, notice: 'short' })).toThrow(
      'INVALID_NOTICE',
    );
    expect(() => checkPrivacy({ ...ok, contact: 'x' })).toThrow(
      'INVALID_CONTACT',
    );
    expect(() => checkPrivacy({ ...ok, retentionMonths: 6 })).toThrow(
      'INVALID_RETENTION_MONTHS',
    );
    expect(() => checkPrivacy({ ...ok, retentionMonths: 121 })).toThrow(
      'INVALID_RETENTION_MONTHS',
    );
  });
});
