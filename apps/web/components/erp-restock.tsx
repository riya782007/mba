'use client';

import { useState } from 'react';

import { AccountRequestError } from './account/client';
import { csv, Table } from './erp-gst';

// Restock suggestions: what each store needs for the next days at its recent
// rate of sale, moved first from warehouses and slow stores of the same legal
// entity, then bought. Idle stock is what a store holds but has not sold.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Site = { id: string; code: string; name?: string; kind?: string };
type Suggestion = {
  sku: string;
  toCode: string;
  fromCode: string | null;
  qty: number;
  coverDays: number | null;
  perWeek: number;
};
type Idle = { code: string; sku: string; qty: number; value: number };
type Result = {
  asOf: string;
  from: string;
  suggestions: Suggestion[];
  idle: Idle[];
  summary: {
    transferLines: number;
    transferQty: number;
    buyLines: number;
    buyQty: number;
    idleLines: number;
    idleValue: number;
  };
};

const units = (milli: number) => (milli / 1000).toLocaleString('en-IN');
const rupees = (p: number) =>
  '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const SELLS = new Set(['store_coco', 'store_fofo', 'shop_in_shop']);

export function RestockCard({
  bi,
  sites,
  call,
}: {
  bi: Bi;
  sites: Site[];
  call: Call;
}) {
  const stores = sites.filter((s) => s.kind && SELLS.has(s.kind));
  const [site, setSite] = useState(''),
    [windowDays, setWindow] = useState('28'),
    [coverDays, setCover] = useState('21'),
    [out, setOut] = useState<Result>(),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const run = async () => {
    wait(true);
    say('');
    try {
      setOut(
        (await call({
          action: 'restock',
          windowDays: Number(windowDays),
          coverDays: Number(coverDays),
          ...(site ? { site } : {}),
        })) as Result,
      );
    } catch (e) {
      setOut(undefined);
      say(
        e instanceof AccountRequestError && e.code === 'INVALID_RESTOCK_WINDOW'
          ? bi(
              'Use 7 to 365 days of sales and 1 to 180 days of cover',
              '7 से 365 दिन की बिक्री और 1 से 180 दिन का कवर चुनें',
            )
          : bi('Could not work out the suggestions', 'सुझाव नहीं बन सके'),
      );
    } finally {
      wait(false);
    }
  };
  const s = out?.summary;
  return (
    <section className="nejCard erpImport" aria-busy={busy}>
      <h3>{bi('Restock suggestions', 'रीस्टॉक सुझाव')}</h3>
      <p>
        {bi(
          'What each store needs for the days ahead at its recent rate of sale. Stock is moved first from warehouses and slow stores of the same legal entity; only the rest is to buy. Nothing is ordered or moved from here.',
          'हर स्टोर को हाल की बिक्री की रफ़्तार से आगे के दिनों के लिए क्या चाहिए। पहले उसी कंपनी के गोदाम और धीमे स्टोर से स्टॉक आता है; बाकी खरीदना है। यहाँ से कुछ ऑर्डर या ट्रांसफर नहीं होता।',
        )}
      </p>
      <label>
        <span>{bi('Store', 'स्टोर')}</span>
        <select value={site} onChange={(e) => setSite(e.target.value)}>
          <option value="">{bi('All stores', 'सभी स्टोर')}</option>
          {stores.map((x) => (
            <option key={x.id} value={x.id}>
              {x.code} · {x.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>{bi('Days of sales to look at', 'कितने दिन की बिक्री देखें')}</span>
        <input
          type="number"
          inputMode="numeric"
          min={7}
          max={365}
          value={windowDays}
          onChange={(e) => setWindow(e.target.value)}
        />
      </label>
      <label>
        <span>{bi('Days of stock to keep', 'कितने दिन का स्टॉक रखें')}</span>
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={180}
          value={coverDays}
          onChange={(e) => setCover(e.target.value)}
        />
      </label>
      <div className="erpImportActions">
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={() => void run()}
        >
          {bi('Show suggestions', 'सुझाव दिखाएँ')}
        </button>
      </div>
      <p role="status" aria-live="polite">
        {msg}
      </p>
      {out && s && (
        <>
          <dl className="erpImportSummary">
            <div>
              <dt>{bi('To move', 'ट्रांसफर करें')}</dt>
              <dd>{units(s.transferQty)}</dd>
            </div>
            <div>
              <dt>{bi('To buy', 'खरीदें')}</dt>
              <dd>{units(s.buyQty)}</dd>
            </div>
            <div>
              <dt>{bi('Idle at stores', 'स्टोर में पड़ा')}</dt>
              <dd>{rupees(s.idleValue)}</dd>
            </div>
          </dl>
          <p>
            {bi(
              `Sales from ${out.from} to ${out.asOf}`,
              `${out.from} से ${out.asOf} तक की बिक्री`,
            )}
          </p>
          <Table
            label={bi('Restock suggestions', 'रीस्टॉक सुझाव')}
            head={[
              'SKU',
              bi('Store', 'स्टोर'),
              bi('Sold a week', 'हफ़्ते की बिक्री'),
              bi('Days left', 'बचे दिन'),
              bi('From', 'कहाँ से'),
              bi('Qty', 'मात्रा'),
            ]}
            rows={out.suggestions.map((r) => [
              r.sku,
              r.toCode,
              units(r.perWeek),
              r.coverDays ?? '—',
              r.fromCode ?? bi('Buy', 'खरीदें'),
              units(r.qty),
            ])}
            empty={bi(
              'Every store has enough for the days you chose',
              'हर स्टोर में चुने दिनों के लिए काफ़ी स्टॉक है',
            )}
          />
          {out.suggestions.length > 0 && (
            <button
              type="button"
              onClick={() =>
                csv(
                  'restock-suggestions.csv',
                  ['SKU', 'Store', 'Sold per week', 'Days left', 'From', 'Qty'],
                  out.suggestions.map((r) => [
                    r.sku,
                    r.toCode,
                    r.perWeek / 1000,
                    r.coverDays ?? '',
                    r.fromCode ?? 'BUY',
                    r.qty / 1000,
                  ]),
                )
              }
            >
              {bi('Download suggestions (CSV)', 'सुझाव डाउनलोड करें (CSV)')}
            </button>
          )}
          <Table
            label={bi('Idle stock', 'पड़ा हुआ स्टॉक')}
            head={[
              bi('Store', 'स्टोर'),
              'SKU',
              bi('Qty', 'मात्रा'),
              bi('Value at cost', 'लागत पर कीमत'),
            ]}
            rows={out.idle.map((r) => [
              r.code,
              r.sku,
              units(r.qty),
              rupees(r.value),
            ])}
            empty={bi(
              'No store holds stock it has not sold in this time',
              'इस दौरान हर स्टोर का स्टॉक बिका है',
            )}
          />
        </>
      )}
    </section>
  );
}
