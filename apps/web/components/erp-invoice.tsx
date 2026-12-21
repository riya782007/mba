'use client';

import type { InvoiceView } from '@mba/erp-core';
import { useEffect, useState } from 'react';

// The printed store bill: a GST tax invoice (Rule 46), or a credit note for a
// refund (Rule 53), sized for an 80 mm or 58 mm counter printer. Built by the
// API from a saved bill, or on the counter from its offline copy.

type Bi = (en: string, hi: string) => string;

const PAPER_KEY = 'mba.erp.paper';
export type PaperWidth = '80mm' | '58mm';

const rupees = (p: number) =>
  (p / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const MODE: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  upi: 'UPI',
  credit_note: 'Credit note',
  gift_voucher: 'Gift voucher',
  loyalty: 'Points',
};

/** The counter's printer width, kept on this device. */
export function usePaperWidth() {
  const [width, setWidth] = useState<PaperWidth>('80mm');
  useEffect(() => {
    const saved = window.localStorage.getItem(PAPER_KEY);
    if (saved === '58mm' || saved === '80mm') setWidth(saved);
  }, []);
  return [
    width,
    (w: PaperWidth) => {
      window.localStorage.setItem(PAPER_KEY, w);
      setWidth(w);
    },
  ] as const;
}

export function PaperPicker({
  bi,
  width,
  set,
}: {
  bi: Bi;
  width: PaperWidth;
  set: (w: PaperWidth) => void;
}) {
  return (
    <label className="invoicePaperPick">
      {bi('Printer paper', 'प्रिंटर पेपर')}
      <select value={width} onChange={(e) => set(e.target.value as PaperWidth)}>
        <option value="80mm">80 mm</option>
        <option value="58mm">58 mm</option>
      </select>
    </label>
  );
}

export function InvoicePaper({
  v,
  width,
}: {
  v: InvoiceView;
  width: PaperWidth;
}) {
  const credit = v.title === 'credit_note';
  const s = v.seller;
  const interstate = v.totals.igst !== 0;
  return (
    <article
      className="invoicePaper printArea"
      data-width={width}
      aria-label={credit ? 'Credit note' : 'Tax invoice'}
    >
      <header>
        <strong>{s.legalName}</strong>
        {s.store !== s.legalName && <span>{s.store}</span>}
        {s.address && <span>{s.address}</span>}
        {s.city && <span>{s.city}</span>}
        {s.gstin && <span>GSTIN {s.gstin}</span>}
        {s.stateCode && <span>State code {s.stateCode}</span>}
      </header>
      <h4>
        {credit ? 'CREDIT NOTE' : 'TAX INVOICE'}
        {v.duplicate && <em> · DUPLICATE</em>}
      </h4>
      <dl className="invoiceMeta">
        <dt>{credit ? 'Note no.' : 'Invoice no.'}</dt>
        <dd>{v.no}</dd>
        <dt>Date</dt>
        <dd>
          {v.date}
          {v.time ? ` ${v.time}` : ''}
        </dd>
        {v.refNo && (
          <>
            <dt>{credit ? 'Against invoice' : 'Refers to'}</dt>
            <dd>{v.refNo}</dd>
          </>
        )}
        {(v.customer.name || v.customer.phone) && (
          <>
            <dt>Customer</dt>
            <dd>
              {[v.customer.name, v.customer.phone].filter(Boolean).join(' · ')}
            </dd>
          </>
        )}
      </dl>
      <table className="invoiceLines">
        <thead>
          <tr>
            <th>Item</th>
            <th>Qty</th>
            <th>Rate</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {v.lines.map((l, i) => (
            <tr key={i}>
              <td>
                {l.name}
                <small>
                  HSN {l.hsn} · GST {l.ratePct}%
                  {l.discount !== 0 && ` · less ${rupees(l.discount)}`}
                </small>
              </td>
              <td>{l.qty}</td>
              <td>{rupees(l.price)}</td>
              <td>{rupees(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="invoiceTax">
        <thead>
          <tr>
            <th>GST</th>
            <th>Taxable</th>
            {interstate ? (
              <th>IGST</th>
            ) : (
              <>
                <th>CGST</th>
                <th>SGST</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {v.taxes.map((t) => (
            <tr key={t.ratePct}>
              <td>{t.ratePct}%</td>
              <td>{rupees(t.taxable)}</td>
              {interstate ? (
                <td>{rupees(t.igst)}</td>
              ) : (
                <>
                  <td>{rupees(t.cgst)}</td>
                  <td>{rupees(t.sgst)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="invoiceTotals">
        <dt>Pieces</dt>
        <dd>{v.totals.pieces}</dd>
        {v.totals.discount !== 0 && (
          <>
            <dt>Discount</dt>
            <dd>{rupees(v.totals.discount)}</dd>
          </>
        )}
        <dt>Taxable value</dt>
        <dd>{rupees(v.totals.taxable)}</dd>
        {interstate ? (
          <>
            <dt>IGST</dt>
            <dd>{rupees(v.totals.igst)}</dd>
          </>
        ) : (
          <>
            <dt>CGST</dt>
            <dd>{rupees(v.totals.cgst)}</dd>
            <dt>SGST</dt>
            <dd>{rupees(v.totals.sgst)}</dd>
          </>
        )}
        {v.totals.roundOff !== 0 && (
          <>
            <dt>Rounding</dt>
            <dd>{rupees(v.totals.roundOff)}</dd>
          </>
        )}
        <dt className="invoiceDue">{credit ? 'Refund' : 'Total'}</dt>
        <dd className="invoiceDue">₹{rupees(v.totals.payable)}</dd>
      </dl>
      <p>{v.words}</p>
      {v.tenders.length > 0 && (
        <p>
          {v.tenders
            .map((t) => `${MODE[t.mode] ?? t.mode} ${rupees(t.amount)}`)
            .join(' · ')}
        </p>
      )}
      {v.offline && <p>Billed with no internet on this counter.</p>}
      {v.contact && (
        <p>To see, correct or erase your mobile number, contact: {v.contact}</p>
      )}
      <footer>
        Prices include GST. This is a computer-generated{' '}
        {credit ? 'credit note' : 'invoice'}.
      </footer>
    </article>
  );
}
