'use client';

import './erp-integration-lab.css';

import {
  labAvailable,
  labBuyer,
  type LabEvent,
  labOrder,
  labQuote,
  type LabResult,
  simulateProvider,
  startLab,
} from '@mba/erp-core';
import { useState } from 'react';

import { ChannelStock } from './erp-channel-stock';

const money = (n: number) =>
  '₹' +
  (n / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const results: Record<LabResult, [string, string]> = {
  unmapped: ['Unknown shop, order or SKU.', 'दुकान, ऑर्डर या SKU अज्ञात है।'],
  duplicate: ['Already processed. No change.', 'पहले हो चुका है। कोई बदलाव नहीं।'],
  conflict: [
    'Order details changed. Review the original.',
    'ऑर्डर बदल गया है। मूल ऑर्डर जाँचें।',
  ],
  stock: ['Insufficient stock. Try fewer pieces.', 'स्टॉक कम है। कम पीस चुनें।'],
  reserved: [
    'Stock reserved once. Try replaying the order.',
    'स्टॉक एक बार आरक्षित हुआ। ऑर्डर फिर से चलाएँ।',
  ],
  inactive: ['Start a new run to reserve stock.', 'स्टॉक के लिए फिर से शुरू करें।'],
  released: [
    'Reservation released. Reset for a new order.',
    'स्टॉक मुक्त हुआ। नए ऑर्डर के लिए रीसेट करें।',
  ],
  locked: [
    'Invoice locked. Cancellation blocked.',
    'इनवॉइस लॉक है। रद्द नहीं कर सकते।',
  ],
  buyer: [
    'Buyer GSTIN rejected. Correct it and retry.',
    'खरीदार का GSTIN गलत है। सुधार कर फिर कोशिश करें।',
  ],
  irpTimeout: [
    'Portal A timed out. Look up this invoice before retrying.',
    'पोर्टल A का समय समाप्त। फिर भेजने से पहले इनवॉइस जाँचें।',
  ],
  lookupFirst: [
    'Result unknown. Registration and cancellation remain blocked.',
    'परिणाम अज्ञात। पंजीकरण और रद्द करना रुके हैं।',
  ],
  noLookup: ['No lookup pending.', 'कोई जाँच लंबित नहीं है।'],
  useBackup: [
    'Portal A confirmed no registration. Try portal B.',
    'पोर्टल A पर पंजीकरण नहीं हुआ। पोर्टल B आज़माएँ।',
  ],
  wrongReceipt: [
    'Receipt mismatch. Keep the invoice locked.',
    'रसीद का मिलान नहीं हुआ। इनवॉइस लॉक रखें।',
  ],
  notCleared: [
    'Portal B needs confirmation from A.',
    'पोर्टल B के लिए A की पुष्टि चाहिए।',
  ],
  backupIssued: [
    'Portal B registered the same test document.',
    'पोर्टल B ने उसी टेस्ट दस्तावेज़ का पंजीकरण किया।',
  ],
  invoiced: ['Test invoice accepted.', 'टेस्ट इनवॉइस स्वीकार हुआ।'],
  invoiceFirst: ['Create the test invoice first.', 'पहले टेस्ट इनवॉइस बनाएँ।'],
  below: ['Below the sample e-way threshold.', 'राशि ई-वे की नमूना सीमा से कम है।'],
  age: [
    'Document date outside the allowed window.',
    'दस्तावेज़ की तारीख मान्य अवधि से बाहर है।',
  ],
  issued: ['Test e-way bill created.', 'टेस्ट ई-वे बिल बना।'],
  check: ['Check the pending payment first.', 'पहले लंबित भुगतान जाँचें।'],
  mismatch: [
    'Payment reference or amount does not match.',
    'भुगतान संदर्भ या राशि नहीं मिली।',
  ],
  timeout: [
    'Unknown result. Check status before retrying.',
    'नतीजा अज्ञात है। फिर से भुगतान से पहले स्थिति जाँचें।',
  ],
  declined: ['Declined. Safe to try again.', 'भुगतान अस्वीकार हुआ। फिर कोशिश करें।'],
  paid: ['Test payment approved once.', 'टेस्ट भुगतान एक बार स्वीकृत हुआ।'],
  optedIn: ['Marketing consent recorded.', 'प्रचार की सहमति मिली।'],
  withdrawn: ['Marketing consent withdrawn.', 'प्रचार की सहमति वापस ली।'],
  suppressed: [
    'Consent withdrawn. Queued offer suppressed.',
    'सहमति वापस ली। कतार में रखा ऑफ़र रोका गया।',
  ],
  payFirst: ['Complete the test payment first.', 'पहले टेस्ट भुगतान पूरा करें।'],
  blocked: [
    'Offer blocked. Check consent and queue again.',
    'ऑफ़र रुका। सहमति जाँचकर फिर कतार में डालें।',
  ],
  queued: [
    'Offer queued. Try withdrawing consent.',
    'ऑफ़र कतार में है। सहमति वापस लेकर देखें।',
  ],
  noQueue: ['No pending offer.', 'कोई ऑफ़र लंबित नहीं है।'],
  delivered: ['Simulated delivery complete.', 'टेस्ट डिलीवरी पूरी हुई।'],
};

export function IntegrationLab({ hi = false }: { hi?: boolean }) {
  const t = (en: string, h: string) => (hi ? h : en);
  const [run, setRun] = useState(() => ({
    state: startLab(),
    log: [] as LabResult[],
  }));
  const [demo, setDemo] = useState(0);
  const [quantity, setQuantity] = useState(24);
  const [destination, setDestination] = useState<'27' | '29'>('29');
  const [mode, setMode] = useState<'card' | 'upi'>('card');
  const { state: s, log } = run;
  const q = labQuote({ quantity, destination });
  const active = !!s.order && !s.cancelled;
  const locked = !s.irn || !!s.paid;
  function send(event: LabEvent) {
    setRun((prev) => {
      const { state, code } = simulateProvider(prev.state, event);
      return { state, log: [code, ...prev.log].slice(0, 8) };
    });
  }
  function reset() {
    setDemo((x) => x + 1);
    setRun({ state: startLab(), log: [] });
    setQuantity(24);
    setDestination('29');
    setMode('card');
  }
  function action(
    label: string,
    event: LabEvent,
    disabled = false,
    primary = false,
  ) {
    return (
      <button
        type="button"
        className={primary ? 'labMain' : ''}
        disabled={disabled}
        onClick={() => send(event)}
      >
        {label}
      </button>
    );
  }
  const order = {
    type: 'order',
    shop: labOrder.shop,
    sku: labOrder.sku,
    id: labOrder.id,
    quantity,
    destination,
  } as const;
  const buyerGstin = labBuyer(destination);
  const registration = s.registration;
  const lookup = {
    type: 'lookupIrn',
    key: registration?.key ?? '',
    buyerGstin,
    gross: q.gross,
  } as const;
  const totals = s.paid?.totals;
  const latest = log[0];
  return (
    <section
      className="providerLab"
      aria-label={t('Provider sandbox', 'प्रदाता सैंडबॉक्स')}
      lang={hi ? 'hi' : 'en'}
    >
      <div className="labTop">
        <div>
          <small>
            MBA / {t('TEST SHOP', 'टेस्ट दुकान')} · {labOrder.id}
          </small>
          <h2>{t('Provider sandbox', 'प्रदाता सैंडबॉक्स')}</h2>
          <p>
            {t(
              'Sample data only. No filings, charges or messages leave this screen.',
              'केवल नमूना डेटा। कोई फाइलिंग, भुगतान या संदेश बाहर नहीं जाता।',
            )}
          </p>
        </div>
        <button type="button" onClick={reset}>
          {t('Reset demo', 'रीसेट करें')}
        </button>
      </div>
      <div className="labStats">
        <div>
          {t('Available', 'उपलब्ध')}
          <strong>
            {labAvailable(s)} / {labOrder.stock}
          </strong>
        </div>
        <div>
          {t('Taxable value', 'कर योग्य मूल्य')}
          <strong>{money(q.taxable)}</strong>
        </div>
        <div>
          {t('Gross incl. GST', 'GST सहित')}
          <strong>{money(q.gross)}</strong>
        </div>
        <div>
          {t('Expected credit', 'अनुमानित जमा')}
          <strong>{totals ? money(totals.net) : '—'}</strong>
        </div>
      </div>
      <div className="labNotice" role="status">
        {latest
          ? t(...results[latest])
          : t(
              'Start with an order. Use 40 pieces to test a stock shortage.',
              'पहले ऑर्डर लें। स्टॉक की कमी जाँचने के लिए 40 पीस चुनें।',
            )}
      </div>
      <ChannelStock key={demo} hi={hi} available={labAvailable(s)} />
      <div className="labGrid">
        <div>
          <h3>
            <span>01</span>
            {t('Marketplace order', 'मार्केटप्लेस ऑर्डर')}
          </h3>
          <p>
            {labOrder.sku} · {t('T-shirts', 'टी-शर्ट')} ·{' '}
            {money(labOrder.unitPrice)} × {quantity}
          </p>
          <div className="labActions">
            <label>
              {t('Pieces', 'पीस')}
              <select
                disabled={!!s.order}
                value={quantity}
                onChange={(e) => setQuantity(Number(e.target.value))}
              >
                {[1, 12, 22, 23, 24, 36, 40].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <label>
              {t('Ship from Mumbai to', 'मुंबई से भेजें')}
              <select
                disabled={!!s.order}
                value={destination}
                onChange={(e) =>
                  setDestination(e.target.value === '29' ? '29' : '27')
                }
              >
                <option value="29">{t('Bengaluru', 'बेंगलुरु')}</option>
                <option value="27">{t('Pune', 'पुणे')}</option>
              </select>
            </label>
          </div>
          <div className="labActions">
            {action(
              active
                ? t('Replay order', 'फिर चलाएँ')
                : t('Import order', 'ऑर्डर लें'),
              order,
              s.cancelled,
              true,
            )}
            {action(
              t('Cancel order', 'रद्द करें'),
              { type: 'cancel' },
              !active || !!registration,
            )}
          </div>
          <p>
            {s.cancelled
              ? t('Cancelled', 'रद्द')
              : active
                ? t('Reserved', 'आरक्षित')
                : t('Awaiting import', 'ऑर्डर की प्रतीक्षा')}
          </p>
        </div>
        <div>
          <h3>
            <span>02</span>
            {t('GST & transport', 'GST और परिवहन')}
          </h3>
          <p>
            HSN {labOrder.hsn} ·{' '}
            {q.tax.igst
              ? 'IGST ' + money(q.tax.igst)
              : 'CGST ' + money(q.tax.cgst) + ' + SGST ' + money(q.tax.sgst)}
          </p>
          <p>
            {labOrder.date} · {q.distance} km ·{' '}
            {q.needsWaybill
              ? t('E-way bill needed', 'ई-वे बिल आवश्यक')
              : t('Below ₹50,000', '₹50,000 से कम')}
          </p>
          <div className="labActions">
            {action(
              s.irn
                ? t('Retry invoice', 'फिर जाँचें')
                : t('Test invoice', 'टेस्ट इनवॉइस'),
              { type: 'invoice', buyerGstin },
              !active || (!!registration && !s.irn),
              true,
            )}
            {action(
              t('Bad GSTIN', 'गलत GSTIN'),
              { type: 'invoice', buyerGstin: 'INVALID' },
              !active || !!registration,
            )}
            {action(
              t('Test e-way bill', 'टेस्ट ई-वे बिल'),
              { type: 'waybill', generatedOn: labOrder.date },
              !s.irn || !q.needsWaybill || !!s.waybill,
            )}
          </div>
          {!s.irn && active && (
            <div className="labActions">
              {!registration &&
                action(t('Simulate IRP timeout', 'IRP टाइमआउट जाँचें'), {
                  type: 'invoice',
                  buyerGstin,
                  outcome: 'timeout',
                })}
              {registration?.phase === 'unknown' && (
                <>
                  <b>{t('Simulate a lookup on portal A', 'पोर्टल A पर जाँचें')}</b>
                  {action(
                    t('Already registered', 'पंजीकरण मिला'),
                    { ...lookup, outcome: 'registered' },
                    false,
                    true,
                  )}
                  {action(t('Receipt mismatch', 'गलत रसीद'), {
                    ...lookup,
                    outcome: 'registered',
                    gross: q.gross + 1,
                  })}
                  {action(t('Still unknown', 'अभी अज्ञात'), {
                    ...lookup,
                    outcome: 'unknown',
                  })}
                  {action(t('Confirmed absent', 'पंजीकरण नहीं हुआ'), {
                    ...lookup,
                    outcome: 'confirmedAbsent',
                  })}
                </>
              )}
              {registration &&
                action(
                  t('Use portal B', 'पोर्टल B चुनें'),
                  { type: 'backupIrp' },
                  registration.phase !== 'cleared',
                  true,
                )}
            </div>
          )}
          {registration && (
            <p>
              {registration.key} ·{' '}
              {registration.phase === 'secondary'
                ? 'IRP B'
                : registration.phase === 'primary'
                  ? 'IRP A'
                  : t('Awaiting registration', 'पंजीकरण शेष')}
            </p>
          )}
          <p>
            {s.irn}{' '}
            {s.waybill && (
              <>
                <br />
                {s.waybill.reference} · {t('until', 'तक')} {s.waybill.until}
              </>
            )}
          </p>
        </div>
        <div>
          <h3>
            <span>03</span>
            {t('Payment terminal', 'भुगतान टर्मिनल')}
          </h3>
          <p>
            {t('Sample fee on card', 'कार्ड का नमूना शुल्क')} 1.75% + GST · UPI 0%
          </p>
          <div className="labActions">
            <select
              aria-label={t('Payment mode', 'भुगतान का तरीका')}
              value={mode}
              disabled={!!s.pending || !!s.paid}
              onChange={(e) =>
                setMode(e.target.value === 'card' ? 'card' : 'upi')
              }
            >
              <option value="card">{t('Card', 'कार्ड')}</option>
              <option value="upi">UPI</option>
            </select>
            {action(
              t('Approve', 'स्वीकृत'),
              { type: 'terminal', mode, outcome: 'approved' },
              locked || !!s.pending,
              true,
            )}
            {action(
              t('Decline', 'अस्वीकृत'),
              { type: 'terminal', mode, outcome: 'declined' },
              locked || !!s.pending,
            )}
            {action(
              t('Timeout', 'टाइमआउट'),
              { type: 'terminal', mode, outcome: 'timeout' },
              locked || !!s.pending,
            )}
          </div>
          {s.pending && (
            <div className="labActions">
              {action(
                t('Check status', 'स्थिति जाँचें'),
                {
                  type: 'status',
                  approved: true,
                  amount: q.gross,
                  reference: s.pending.reference,
                },
                false,
                true,
              )}
              {action(t('Wrong amount', 'गलत राशि'), {
                type: 'status',
                approved: true,
                amount: q.gross + 1,
                reference: s.pending.reference,
              })}
            </div>
          )}
          <p>
            {s.pending?.reference}
            {s.paid && totals && (
              <>
                {s.paid.reference} · {t('Fee', 'शुल्क')} {money(totals.fee)} + GST{' '}
                {money(totals.feeGst)}
                <br />
                <b>
                  {t('Net credit', 'शुद्ध जमा')} {money(totals.net)}
                </b>
              </>
            )}
          </p>
        </div>
        <div>
          <h3>
            <span>04</span>
            {t('WhatsApp offer', 'WhatsApp ऑफ़र')}
          </h3>
          <p>
            TEST_OFFER_01 ·{' '}
            {s.consent
              ? t('Opted in', 'सहमति मिली')
              : t('No marketing consent', 'प्रचार की सहमति नहीं')}
          </p>
          <div className="labActions">
            {action(
              s.consent
                ? t('Withdraw consent', 'सहमति वापस लें')
                : t('Opt in', 'सहमति दें'),
              { type: 'consent', granted: !s.consent },
              !s.paid,
              true,
            )}
            {action(
              t('Queue offer', 'कतार में डालें'),
              { type: 'queue' },
              !s.paid || s.message === 'delivered',
            )}
            {action(
              t('Simulate delivery', 'टेस्ट डिलीवरी'),
              { type: 'dispatch' },
              !s.paid || s.message === 'delivered',
            )}
          </div>
          <p>
            {s.message === 'idle'
              ? t('No offer queued', 'कतार खाली है')
              : t(...results[s.message])}
          </p>
        </div>
      </div>
      {log.length > 0 && (
        <details>
          <summary>
            {t('Recent events', 'हाल की गतिविधि')} ({log.length})
          </summary>
          <ol>
            {log.map((code, i) => (
              <li key={i}>{t(...results[code])}</li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
