import { createHmac, randomUUID } from 'node:crypto';

import type { createDatabase } from '@mba/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hash, seal } from '../src/website-core';
import { nextOrderState, track, webhook } from '../src/website-razorpay';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('nextOrderState', () => {
  it('transitions unpaid order to paid on exact timely capture', () => {
    expect(
      nextOrderState({
        currentState: 'unpaid',
        orderAmount: 18000,
        expired: false,
        kind: 'captured',
        eventAmount: 18000,
        totalRefundedAfter: 0,
      }),
    ).toEqual({ state: 'paid', reconciliation: false });
  });

  it('routes late, wrong-amount, or creating-state captures to review', () => {
    expect(
      nextOrderState({
        currentState: 'unpaid',
        orderAmount: 18000,
        expired: true,
        kind: 'captured',
        eventAmount: 18000,
        totalRefundedAfter: 0,
      }),
    ).toEqual({ state: 'review', reconciliation: true });

    expect(
      nextOrderState({
        currentState: 'unpaid',
        orderAmount: 18000,
        expired: false,
        kind: 'captured',
        eventAmount: 17999,
        totalRefundedAfter: 0,
      }),
    ).toEqual({ state: 'review', reconciliation: true });

    expect(
      nextOrderState({
        currentState: 'creating',
        orderAmount: 18000,
        expired: false,
        kind: 'captured',
        eventAmount: 18000,
        totalRefundedAfter: 0,
      }),
    ).toEqual({ state: 'review', reconciliation: true });
  });

  it('never overwrites paid, shortage, accepted, refund_due or refunded on unexpected events', () => {
    for (const currentState of [
      'paid',
      'shortage',
      'accepted',
      'refund_due',
      'refunded',
    ]) {
      expect(
        nextOrderState({
          currentState,
          orderAmount: 18000,
          expired: false,
          kind: 'captured',
          eventAmount: 18000,
          totalRefundedAfter: 0,
        }),
      ).toEqual({ state: currentState, reconciliation: true });
    }

    for (const currentState of ['paid', 'shortage', 'accepted', 'refunded']) {
      expect(
        nextOrderState({
          currentState,
          orderAmount: 18000,
          expired: false,
          kind: 'refunded',
          eventAmount: 18000,
          totalRefundedAfter: 18000,
        }),
      ).toEqual({ state: currentState, reconciliation: true });
    }
  });

  it('keeps partial refunds in refund_due with reconciliation and marks refunded on full total', () => {
    expect(
      nextOrderState({
        currentState: 'refund_due',
        orderAmount: 18000,
        expired: false,
        kind: 'refunded',
        eventAmount: 10000,
        totalRefundedAfter: 10000,
      }),
    ).toEqual({ state: 'refund_due', reconciliation: true });

    expect(
      nextOrderState({
        currentState: 'refund_due',
        orderAmount: 18000,
        expired: false,
        kind: 'refunded',
        eventAmount: 8000,
        totalRefundedAfter: 18000,
      }),
    ).toEqual({ state: 'refunded', reconciliation: false });

    expect(
      nextOrderState({
        currentState: 'refund_due',
        orderAmount: 18000,
        expired: false,
        kind: 'refunded',
        eventAmount: 20000,
        totalRefundedAfter: 20000,
      }),
    ).toEqual({ state: 'refund_due', reconciliation: true });
  });
});

describe('merchant webhook and tracking guards', () => {
  const org = randomUUID();
  const keyId = randomUUID();
  const webhookSecret = 'whsec_' + randomUUID();
  const keySecret = 'rzp_sec_' + randomUUID();

  function makeDb(responses: Array<{ rows: unknown[] }>) {
    let idx = 0;
    const execute = vi.fn(async () => responses[idx++] ?? { rows: [] });
    const db = {
      withTenant: async (
        _scope: unknown,
        fn: (tx: { execute: typeof execute }) => Promise<unknown>,
      ) => fn({ execute }),
    } as unknown as ReturnType<typeof createDatabase>;
    return { db, execute };
  }

  function sealedKey(secret = webhookSecret) {
    return seal(
      JSON.stringify({
        keyId: 'rzp_test_fixture123',
        keySecret,
        webhookSecret: secret,
      }),
      org + keyId,
    );
  }

  it('rejects bad signature, other-merchant signature, malformed JSON and invalid currency', async () => {
    vi.stubEnv(
      'WEBSITE_ENCRYPTION_KEY',
      Buffer.alloc(32, 9).toString('base64'),
    );
    const encrypted = sealedKey();

    const { db: dbBadSig } = makeDb([
      { rows: [{ id: keyId, encrypted_credentials: encrypted }] },
    ]);
    await expect(
      webhook(dbBadSig, org, keyId, Buffer.from('{}'), 'wrong-sig'),
    ).rejects.toMatchObject({ status: 401 });

    const otherSig = createHmac('sha256', 'other-merchant-secret')
      .update('{}')
      .digest('hex');
    const { db: dbOtherMerchant } = makeDb([
      { rows: [{ id: keyId, encrypted_credentials: encrypted }] },
    ]);
    await expect(
      webhook(dbOtherMerchant, org, keyId, Buffer.from('{}'), otherSig),
    ).rejects.toMatchObject({ status: 401 });

    const badJson = Buffer.from('{not-json');
    const badJsonSig = createHmac('sha256', webhookSecret)
      .update(badJson)
      .digest('hex');
    const { db: dbBadJson } = makeDb([
      { rows: [{ id: keyId, encrypted_credentials: encrypted }] },
    ]);
    await expect(
      webhook(dbBadJson, org, keyId, badJson, badJsonSig),
    ).rejects.toMatchObject({ status: 400 });

    const usdPayload = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_usd12345',
              order_id: 'order_usd12345',
              amount: 18000,
              currency: 'USD',
              status: 'captured',
            },
          },
        },
      }),
    );
    const usdSig = createHmac('sha256', webhookSecret)
      .update(usdPayload)
      .digest('hex');
    const { db: dbUsd } = makeDb([
      { rows: [{ id: keyId, encrypted_credentials: encrypted }] },
    ]);
    await expect(
      webhook(dbUsd, org, keyId, usdPayload, usdSig),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects duplicate event with tampered payload and accepts identical replay', async () => {
    vi.stubEnv(
      'WEBSITE_ENCRYPTION_KEY',
      Buffer.alloc(32, 9).toString('base64'),
    );
    const encrypted = sealedKey();
    const entity = {
      id: 'pay_dup12345',
      order_id: 'order_dup12345',
      amount: 18000,
      currency: 'INR',
      status: 'captured',
    };
    const body = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity } },
      }),
    );
    const sig = createHmac('sha256', webhookSecret).update(body).digest('hex');

    const { db: dbReplay } = makeDb([
      { rows: [{ id: keyId, encrypted_credentials: encrypted }] },
      { rows: [] }, // lock
      {
        rows: [
          {
            id: randomUUID(),
            state: 'paid',
            key_id: keyId,
            amount: 18000,
            expired: false,
          },
        ],
      },
      { rows: [{ digest: hash(JSON.stringify(entity)) }] },
    ]);
    await expect(webhook(dbReplay, org, keyId, body, sig)).resolves.toEqual({
      ok: true,
    });

    const { db: dbTampered } = makeDb([
      { rows: [{ id: keyId, encrypted_credentials: encrypted }] },
      { rows: [] }, // lock
      {
        rows: [
          {
            id: randomUUID(),
            state: 'paid',
            key_id: keyId,
            amount: 18000,
            expired: false,
          },
        ],
      },
      { rows: [{ digest: hash('different-entity') }] },
    ]);
    await expect(
      webhook(dbTampered, org, keyId, body, sig),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('blocks confirm when provider_order is missing or signature is forged', async () => {
    vi.stubEnv(
      'WEBSITE_ENCRYPTION_KEY',
      Buffer.alloc(32, 9).toString('base64'),
    );
    const orderId = randomUUID();
    const token = 'a'.repeat(43);

    const txCreating = {
      execute: vi.fn().mockResolvedValueOnce({
        rows: [
          {
            id: orderId,
            key_id: keyId,
            provider_order: null,
            state: 'creating',
            amount: 18000,
          },
        ],
      }),
    };
    await expect(
      track(txCreating as never, org, {
        action: 'confirm',
        order: orderId,
        token,
        payment: 'pay_123456',
        signature: 'a'.repeat(64),
      }),
    ).rejects.toMatchObject({ status: 409 });

    const txBadSig = {
      execute: vi
        .fn()
        .mockResolvedValueOnce({
          rows: [
            {
              id: orderId,
              key_id: keyId,
              provider_order: 'order_123456',
              state: 'unpaid',
              amount: 18000,
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [{ id: keyId, encrypted_credentials: sealedKey() }],
        }),
    };
    await expect(
      track(txBadSig as never, org, {
        action: 'confirm',
        order: orderId,
        token,
        payment: 'pay_123456',
        signature: '0'.repeat(64),
      }),
    ).rejects.toMatchObject({ status: 401 });
  });
});
