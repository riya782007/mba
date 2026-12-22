import { describe, expect, it } from 'vitest';

import {
  BREACH_REPORT_HOURS,
  breachState,
  checkBreach,
  checkPrivacy,
  checkStepTime,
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

describe('data breaches', () => {
  const b = {
    awareAt: '2026-12-22T10:00:00+05:30',
    summary: 'A counter tablet with the shopper list was stolen at MUM1.',
    data: 'Mobile numbers and names',
    affected: 140,
    impact: 'Shoppers may get calls from strangers.',
    mitigation: 'Tablet locked and wiped remotely; passwords changed.',
    shopperSteps: 'Ignore calls asking for OTPs or payments.',
  };
  it('checks a breach and keeps the time in UTC', () => {
    expect(checkBreach(b, '2026-12-22T06:00:00Z')).toEqual({
      ...b,
      awareAt: '2026-12-22T04:30:00.000Z',
    });
    expect(
      checkBreach(
        { ...b, summary: '  short summary text ', affected: null },
        '2026-12-23T00:00:00Z',
      ),
    ).toMatchObject({ summary: 'short summary text', affected: null });
  });
  it('refuses a breach found in the future or with missing words', () => {
    expect(() => checkBreach(b, '2026-12-22T04:00:00Z')).toThrow(
      'AWARE_IN_FUTURE',
    );
    expect(() =>
      checkBreach({ ...b, awareAt: '2026-12-22' }, '2026-12-23T00:00:00Z'),
    ).toThrow('INVALID_AWARE_AT');
    expect(() => checkBreach(b, 'later')).toThrow('INVALID_NOW');
    for (const [k, code] of [
      ['summary', 'INVALID_SUMMARY'],
      ['data', 'INVALID_DATA'],
      ['impact', 'INVALID_IMPACT'],
      ['mitigation', 'INVALID_MITIGATION'],
      ['shopperSteps', 'INVALID_SHOPPER_STEPS'],
    ] as const)
      expect(() =>
        checkBreach({ ...b, [k]: 'x' }, '2026-12-23T00:00:00Z'),
      ).toThrow(code);
    expect(() =>
      checkBreach({ ...b, affected: -1 }, '2026-12-23T00:00:00Z'),
    ).toThrow('INVALID_AFFECTED');
  });
  it('keeps step times between finding out and now', () => {
    const aware = '2026-12-22T04:30:00.000Z';
    expect(
      checkStepTime('2026-12-22T11:00:00+05:30', aware, '2026-12-22T06:00:00Z'),
    ).toBe('2026-12-22T05:30:00.000Z');
    expect(() =>
      checkStepTime('2026-12-22T07:00:00Z', aware, '2026-12-22T06:00:00Z'),
    ).toThrow('STEP_IN_FUTURE');
    expect(() =>
      checkStepTime('2026-12-22T04:00:00Z', aware, '2026-12-22T06:00:00Z'),
    ).toThrow('STEP_BEFORE_AWARE');
    expect(() => checkStepTime('soon', aware, '2026-12-22T06:00:00Z')).toThrow(
      'INVALID_STEP_AT',
    );
  });
  it('counts 72 hours to the full report', () => {
    const open = {
      awareAt: '2026-12-22T04:30:00.000Z',
      boardToldAt: null,
      shoppersToldAt: null,
      boardReportAt: null,
      closedAt: null,
    };
    expect(BREACH_REPORT_HOURS).toBe(72);
    expect(breachState(open, '2026-12-22T05:30:00Z')).toEqual({
      reportDue: '2026-12-25T04:30:00.000Z',
      hoursLeft: 71,
      board: 'due',
      shoppers: 'due',
      report: 'due',
      state: 'open',
    });
    expect(breachState(open, '2026-12-24T05:00:00Z')).toMatchObject({
      hoursLeft: 23,
      state: 'report_due',
    });
    expect(
      breachState(
        { ...open, boardToldAt: '2026-12-22T06:00:00Z' },
        '2026-12-25T05:00:00Z',
      ),
    ).toMatchObject({
      hoursLeft: -1,
      board: 'done',
      shoppers: 'late',
      report: 'late',
      state: 'overdue',
    });
    expect(
      breachState(
        { ...open, boardReportAt: '2026-12-24T06:00:00Z' },
        '2026-12-26T00:00:00Z',
      ),
    ).toMatchObject({ report: 'done', state: 'reported' });
    expect(
      breachState(
        { ...open, closedAt: '2026-12-30T00:00:00Z' },
        '2026-12-31T00:00:00Z',
      ).state,
    ).toBe('closed');
  });
});
