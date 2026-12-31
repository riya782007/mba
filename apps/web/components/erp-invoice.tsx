'use client';

import type { InvoiceView } from '@mba/erp-core';
import { isWebSerialSupported, listQzPrinters } from '@mba/labels';
import { useEffect, useState } from 'react';

import {
  type Cols,
  type CounterPrinter,
  printFailure,
  printInvoice,
  type PrintTo,
  testInvoice,
} from './erp-receipt';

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

const PRINTER_KEY = 'mba.erp.printer';

export const colsFor = (w: PaperWidth): Cols => (w === '58mm' ? 32 : 48);

export function printProblem(bi: Bi, e: unknown) {
  const kind = printFailure(e);
  return kind === 'qz'
    ? bi(
        'Could not reach QZ Tray. Start it on this computer, or print with the print box.',
        'QZ Tray से जुड़ नहीं सका। इस कंप्यूटर पर इसे चालू करें, या प्रिंट बॉक्स से प्रिंट करें।',
      )
    : kind === 'serial'
      ? bi(
          'Could not reach the printer on the USB cable. Check the cable, or print with the print box.',
          'USB केबल वाले प्रिंटर तक नहीं पहुँच सका। केबल देखें, या प्रिंट बॉक्स से प्रिंट करें।',
        )
      : bi(
          'The printer did not take the bill. Try again, or print with the print box.',
          'प्रिंटर ने बिल नहीं लिया। फिर कोशिश करें, या प्रिंट बॉक्स से प्रिंट करें।',
        );
}
const BROWSER: CounterPrinter = { to: 'browser', printer: '', auto: false };

/** Where this counter prints bills, kept on this device. */
export function useCounterPrinter() {
  const [printer, setPrinter] = useState<CounterPrinter>(BROWSER);
  useEffect(() => {
    try {
      const saved = JSON.parse(
        window.localStorage.getItem(PRINTER_KEY) ?? 'null',
      ) as Partial<CounterPrinter> | null;
      if (saved && ['browser', 'qz', 'serial'].includes(saved.to as string))
        setPrinter({
          to: saved.to as PrintTo,
          printer: typeof saved.printer === 'string' ? saved.printer : '',
          auto: saved.auto === true,
        });
    } catch {
      // A damaged setting falls back to the print box.
    }
  }, []);
  return [
    printer,
    (p: CounterPrinter) => {
      window.localStorage.setItem(PRINTER_KEY, JSON.stringify(p));
      setPrinter(p);
    },
  ] as const;
}

/** Paper width and where bills print: the browser box or the printer itself. */
export function PrinterPicker({
  bi,
  width,
  setWidth,
  printer,
  setPrinter,
}: {
  bi: Bi;
  width: PaperWidth;
  setWidth: (w: PaperWidth) => void;
  printer: CounterPrinter;
  setPrinter: (p: CounterPrinter) => void;
}) {
  const [names, setNames] = useState<string[]>([]);
  const [note, say] = useState('');
  return (
    <details className="invoicePrinter">
      <summary>
        {bi('Printer', 'प्रिंटर')}:{' '}
        {printer.to === 'browser'
          ? bi('print box', 'प्रिंट बॉक्स')
          : printer.to === 'qz'
            ? printer.printer || 'QZ Tray'
            : bi('USB cable', 'USB केबल')}{' '}
        · {width === '80mm' ? '80 mm' : '58 mm'}
      </summary>
      <PaperPicker bi={bi} width={width} set={setWidth} />
      <label className="invoicePaperPick">
        {bi('Print to', 'कहाँ प्रिंट करें')}
        <select
          value={printer.to}
          onChange={(e) =>
            setPrinter({ ...printer, to: e.target.value as PrintTo })
          }
        >
          <option value="browser">
            {bi('Browser print box', 'ब्राउज़र प्रिंट बॉक्स')}
          </option>
          <option value="qz">
            {bi('Receipt printer through QZ Tray', 'QZ Tray से रसीद प्रिंटर')}
          </option>
          <option value="serial" disabled={!isWebSerialSupported()}>
            {bi(
              'Receipt printer on a USB cable (Chrome or Edge)',
              'USB केबल पर रसीद प्रिंटर (Chrome या Edge)',
            )}
          </option>
        </select>
      </label>
      {printer.to === 'qz' && (
        <label className="invoicePaperPick">
          {bi('Receipt printer', 'रसीद प्रिंटर')}
          <select
            value={printer.printer}
            onFocus={() => {
              if (names.length) return;
              say('');
              void listQzPrinters()
                .then(setNames)
                .catch(() =>
                  say(
                    bi(
                      'QZ Tray is not running on this computer. Start it, or use the print box.',
                      'इस कंप्यूटर पर QZ Tray नहीं चल रहा। इसे चालू करें, या प्रिंट बॉक्स चुनें।',
                    ),
                  ),
                );
            }}
            onChange={(e) =>
              setPrinter({ ...printer, printer: e.target.value })
            }
          >
            <option value="">{bi('Choose a printer', 'प्रिंटर चुनें')}</option>
            {[...new Set([printer.printer, ...names].filter(Boolean))].map(
              (n) => (
                <option key={n}>{n}</option>
              ),
            )}
          </select>
        </label>
      )}
      {printer.to !== 'browser' && (
        <>
          <label className="invoicePaperPick">
            <input
              type="checkbox"
              checked={printer.auto}
              onChange={(e) =>
                setPrinter({ ...printer, auto: e.target.checked })
              }
            />{' '}
            {bi('Print each bill when saved', 'हर बिल सहेजते ही प्रिंट करें')}
          </label>
          <button
            type="button"
            disabled={printer.to === 'qz' && !printer.printer}
            onClick={() => {
              say('');
              printInvoice(testInvoice(), printer, colsFor(width))
                .then(() => say(bi('Test bill sent', 'टेस्ट बिल भेजा')))
                .catch((e: unknown) => say(printProblem(bi, e)));
            }}
          >
            {bi('Print a test bill', 'टेस्ट बिल प्रिंट करें')}
          </button>
        </>
      )}
      {note && <small role="status">{note}</small>}
    </details>
  );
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
  // A shop that may not collect GST prints a bill of supply with no tax.
  const supply = v.title === 'bill_of_supply';
  const s = v.seller;
  const interstate = v.totals.igst !== 0;
  const noTax = v.taxFree;
  return (
    <article
      className="invoicePaper printArea"
      data-width={width}
      aria-label={
        credit ? 'Credit note' : supply ? 'Bill of supply' : 'Tax invoice'
      }
    >
      <div className="invoiceSeller">
        <strong>{s.legalName}</strong>
        {s.store !== s.legalName && <span>{s.store}</span>}
        {s.address && <span>{s.address}</span>}
        {s.city && <span>{s.city}</span>}
        {s.gstin && <span>GSTIN {s.gstin}</span>}
        {s.stateCode && <span>State code {s.stateCode}</span>}
      </div>
      <h4>
        {credit ? 'CREDIT NOTE' : supply ? 'BILL OF SUPPLY' : 'TAX INVOICE'}
        {v.duplicate && <em> · DUPLICATE</em>}
      </h4>
      <dl className="invoiceMeta">
        <dt>{credit ? 'Note no.' : supply ? 'Bill no.' : 'Invoice no.'}</dt>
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
                  HSN {l.hsn}
                  {!noTax && ` · GST ${l.ratePct}%`}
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
      {!noTax && (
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
      )}
      <dl className="invoiceTotals">
        <dt>Pieces</dt>
        <dd>{v.totals.pieces}</dd>
        {v.totals.discount !== 0 && (
          <>
            <dt>Discount</dt>
            <dd>{rupees(v.totals.discount)}</dd>
          </>
        )}
        {!noTax && (
          <>
            <dt>Taxable value</dt>
            <dd>{rupees(v.totals.taxable)}</dd>
          </>
        )}
        {noTax ? null : interstate ? (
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
      {v.declaration && <p>{v.declaration}</p>}
      <footer>
        {noTax ? '' : 'Prices include GST. '}This is a computer-generated{' '}
        {credit ? 'credit note' : supply ? 'bill' : 'invoice'}.
      </footer>
    </article>
  );
}
