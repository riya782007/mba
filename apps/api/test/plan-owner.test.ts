import { describe, expect, it } from 'vitest';

import { pauseAllowance, reminders } from '../src/plan-owner';

const DAY = 86_400_000;
const now = Date.parse('2027-03-01T06:00:00Z');
const iso = (t: number) => new Date(t).toISOString();

describe('pause allowance', () => {
  it('counts days used in the last year and the current resume date', () => {
    const a = pauseAllowance(
      [
        // ended early: 10 of 30 days used
        { from: now - 100 * DAY, until: now - 70 * DAY, ended: now - 90 * DAY },
        // still paused, 5 days in, 25 to go
        { from: now - 5 * DAY, until: now + 25 * DAY, ended: null },
      ],
      now,
    );
    expect(a).toEqual({ used: 15, left: 75, resumeAt: now + 25 * DAY });
  });
  it('forgets pauses older than a year and never goes below zero', () => {
    expect(
      pauseAllowance(
        [{ from: now - 500 * DAY, until: now - 420 * DAY, ended: null }],
        now,
      ),
    ).toEqual({ used: 0, left: 90, resumeAt: null });
    expect(
      pauseAllowance(
        [{ from: now - 200 * DAY, until: now - 50 * DAY, ended: null }],
        now,
      ).left,
    ).toBe(0);
  });
});

describe('reminders', () => {
  const trial = (status: string, end: number) => ({
    status,
    trialEnd: iso(end),
  });
  const sub = (
    over: Partial<Parameters<typeof reminders>[1][number]>,
  ): Parameters<typeof reminders>[1][number] => ({
    code: 'combo',
    status: 'active',
    method: 'razorpay',
    amount: 800000,
    periodEnd: iso(now + 20 * DAY),
    accessEnd: iso(now + 20 * DAY),
    ...over,
  });
  it('warns three days before the trial ends, and after it ends', () => {
    expect(
      reminders(trial('trial', now + 2 * DAY), [], null, now).map(
        (r) => r.kind,
      ),
    ).toEqual(['trial_ending']);
    expect(reminders(trial('trial', now + 6 * DAY), [], null, now)).toEqual([]);
    expect(reminders(trial('locked', now - DAY), [], null, now)[0]?.kind).toBe(
      'trial_ended',
    );
  });
  it('tells autopay shops before a charge and cash shops before access ends', () => {
    expect(
      reminders(
        trial('active', now - 30 * DAY),
        [sub({ periodEnd: iso(now + 2 * DAY), accessEnd: iso(now + 5 * DAY) })],
        null,
        now,
      )[0],
    ).toMatchObject({ kind: 'renewal', amount: 800000, code: 'combo' });
    expect(
      reminders(
        trial('active', now - 30 * DAY),
        [sub({ method: 'cash', accessEnd: iso(now + 6 * DAY) })],
        null,
        now,
      )[0]?.kind,
    ).toBe('pay_manual');
  });
  it('puts a failed payment first and warns a week before a pause ends', () => {
    const kinds = reminders(
      trial('trial', now + DAY),
      [sub({ status: 'halted', accessEnd: iso(now + 4 * DAY) })],
      null,
      now,
    ).map((r) => r.kind);
    expect(kinds[0]).toBe('payment_failed');
    expect(
      reminders(
        trial('active', now - 30 * DAY),
        [sub({ status: 'paused' })],
        now + 5 * DAY,
        now,
      )[0]?.kind,
    ).toBe('resuming');
    expect(
      reminders(
        trial('active', now - 30 * DAY),
        [sub({ status: 'paused' })],
        now + 40 * DAY,
        now,
      )[0]?.kind,
    ).toBe('paused');
  });
});
