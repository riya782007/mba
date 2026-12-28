'use client';

import type { PurchasePlan } from '@mba/erp-core';
import { type ComponentProps, useState } from 'react';

import { csv, Table } from './erp-gst';

type Bi = (en: string, hi: string) => string;
type Site = {
  id: string;
  code: string;
  name: string;
  unit: string;
  unitCode: string;
  kind: string;
  active: boolean;
};
type Result = PurchasePlan & { asOf: string; from: string };
const units = (milli: number) => (milli / 1000).toLocaleString('en-IN');
const rupees = (p: number) =>
  '₹' +
  Math.trunc(p / 100).toLocaleString('en-IN') +
  '.' +
  String(p % 100).padStart(2, '0');
const decimal = (n: number, places: number) => {
  const digits = String(n).padStart(places + 1, '0');
  return digits.slice(0, -places) + '.' + digits.slice(-places);
};
const SELLS = new Set(['store_coco', 'store_fofo', 'shop_in_shop']);
const safeCell = (text: string) => {
  const plain = text.replace(/[\r\n\t]/g, ' ');
  return /^\s*[=+@-]/.test(plain) ? "'" + plain : plain;
};
const valid = (v: string, min: number, max: number) =>
  /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max;

export function RestockCard({
  bi,
  sites,
  call,
}: {
  bi: Bi;
  sites: Site[];
  call: (body: Record<string, unknown>) => Promise<unknown>;
}) {
  const [unit, setUnit] = useState(''),
    [site, setSite] = useState(''),
    [change, setChange] = useState(0),
    [adjust, setAdjust] = useState(false),
    [windowDays, setWindow] = useState('28'),
    [coverDays, setCover] = useState('21'),
    [leadDays, setLead] = useState('0'),
    [out, setOut] = useState<Result>(),
    [busy, wait] = useState(false),
    [msg, say] = useState('');
  const stores = sites.filter(
    (s) => s.active && SELLS.has(s.kind) && (!unit || unit === s.unit),
  );
  const codes = new Map(sites.map((s) => [s.unit, s.unitCode]));
  const entities = Array.from(codes, ([id, code]) => ({ id, code })).sort(
    (a, b) => a.code.localeCompare(b.code),
  );
  const entity = (id: string) => codes.get(id) ?? id;
  const ok =
    valid(windowDays, 7, 365) &&
    valid(coverDays, 1, 180) &&
    valid(leadDays, 0, 90);
  const reset = () => {
    setOut(undefined);
    say('');
  };
  const run = async () => {
    if (!ok || busy) return;
    reset();
    wait(true);
    try {
      setOut(
        (await call({
          action: 'restock',
          ...(change ? { demandChange: change } : {}),
          ...(adjust ? { adjustForStockouts: true } : {}),
          windowDays: Number(windowDays),
          coverDays: Number(coverDays),
          leadDays: Number(leadDays),
          ...(site ? { site } : {}),
          ...(unit ? { unit } : {}),
        })) as Result,
      );
    } catch {
      say(
        bi(
          'Could not load the plan. Please try again.',
          'योजना लोड नहीं हुई। फिर कोशिश करें।',
        ),
      );
    } finally {
      wait(false);
    }
  };
  const title = bi('Purchase planning', 'खरीद योजना');
  const missing = bi('Price needed', 'दर चाहिए');
  const basis = (v: string) => (v === 'item' ? 'SKU' : bi('Style', 'स्टाइल'));
  const exportPlan = (plan: Result) =>
    csv(
      'purchase-plan-' + plan.asOf + '.csv',
      [
        'Entity',
        'Vendor code',
        'Vendor',
        'Store',
        'SKU',
        'UOM',
        'Quantity',
        'Rate INR',
        'Before GST INR',
        'Basis',
        'Effective from',
        'Sales from',
        'Sales to',
        'Cover days',
        'Lead days',
        'Demand basis',
      ],
      plan.groups.flatMap((g) =>
        g.lines.map((l) => {
          const best = l.offers[0];
          return [
            safeCell(entity(g.unit)),
            safeCell(g.code ?? ''),
            safeCell(g.name ?? 'PRICE NEEDED'),
            safeCell(l.toCode),
            safeCell(l.sku),
            safeCell(l.uom),
            decimal(l.qty, 3),
            best ? decimal(best.rate, 2) : '',
            l.amount === null ? '' : decimal(l.amount, 2),
            best?.basis ?? '',
            best?.from ?? '',
            plan.from,
            plan.asOf,
            coverDays,
            leadDays,
            adjust ? 'Availability with fallback' : 'Calendar',
          ];
        }),
      ),
    );
  const exportCover = (plan: Result) =>
    csv(
      'stock-cover-' + plan.asOf + '.csv',
      [
        'Entity',
        'Store',
        'SKU',
        'Size',
        'Colour',
        'UOM',
        'From',
        'To',
        'Net units',
        'Available days',
        'Days used',
        'Calendar target',
        'Plan target',
        'Move',
        'Buy',
      ],
      plan.forecasts.map((f) => [
        ...[
          entity(f.unit),
          f.code,
          f.sku,
          f.size ?? '',
          f.colour ?? '',
          f.uom,
        ].map(safeCell),
        plan.from,
        plan.asOf,
        decimal(f.sold, 3),
        String(f.availableDays ?? ''),
        String(f.rateDays),
        decimal(f.calendarTarget, 3),
        decimal(f.target, 3),
        decimal(f.move, 3),
        decimal(f.buy, 3),
      ]),
    );
  const s = out?.summary;
  const dayField = (
    label: string,
    value: string,
    update: (v: string) => void,
    min: number,
    max: number,
  ) => (
    <label>
      <span>{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        aria-invalid={!valid(value, min, max)}
        onChange={(e) => update(e.target.value)}
      />
    </label>
  );
  return (
    <section
      className="nejCard erpImport purchasePlan"
      aria-label={title}
      aria-busy={busy}
    >
      <h3>{title}</h3>
      <p>
        {bi(
          'Plan for the delivery wait plus the stock you want afterwards. Review transfers and incoming supply before buying. Nothing is ordered or moved here.',
          'डिलीवरी तक और उसके बाद के लिए स्टॉक की योजना बनाएँ। खरीद से पहले ट्रांसफर और आने वाला माल देखें। यहाँ से ऑर्डर या ट्रांसफर नहीं होता।',
        )}
      </p>
      <fieldset className="planControls" disabled={busy} onChange={reset}>
        <label>
          <span>{bi('Legal entity', 'कानूनी इकाई')}</span>
          <select
            value={unit}
            onChange={(e) => {
              setUnit(e.target.value);
              setSite('');
            }}
          >
            <option value="">{bi('All entities', 'सभी इकाइयाँ')}</option>
            {entities.map((e) => (
              <option key={e.id} value={e.id}>
                {e.code}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{bi('Store', 'स्टोर')}</span>
          <select value={site} onChange={(e) => setSite(e.target.value)}>
            <option value="">{bi('All stores', 'सभी स्टोर')}</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>
        </label>
        {dayField(
          bi('Sales history (days)', 'बिक्री के दिन'),
          windowDays,
          setWindow,
          7,
          365,
        )}
        {dayField(
          bi('Lead time (days)', 'डिलीवरी के दिन'),
          leadDays,
          setLead,
          0,
          90,
        )}
        {dayField(
          bi('Cover after delivery', 'डिलीवरी के बाद दिन'),
          coverDays,
          setCover,
          1,
          180,
        )}
        <label>
          {bi('Seasonal demand', 'मौसमी माँग')}
          <select
            value={change}
            onChange={(e) => {
              reset();
              setChange(Number(e.target.value));
            }}
          >
            {[-50, -25, -10, 0, 10, 25, 50, 75, 100, 150, 200].map((x) => (
              <option key={x} value={x}>
                {x
                  ? (x > 0 ? '+' : '') + x + '%'
                  : bi('Recent pace', 'हाल की बिक्री')}
              </option>
            ))}
          </select>
        </label>
        <label>
          {bi('Demand basis', 'माँग का आधार')}
          <select
            value={adjust ? 'available' : 'calendar'}
            onChange={(e) => setAdjust(e.target.value === 'available')}
          >
            <option value="calendar">{bi('Calendar days', 'सभी दिन')}</option>
            <option value="available">
              {bi('In-stock days', 'स्टॉक वाले दिन')}
            </option>
          </select>
        </label>
        <button
          type="button"
          className="primary"
          disabled={!ok || busy}
          onClick={() => void run()}
        >
          {bi('Show suggestions', 'सुझाव दिखाएँ')}
        </button>
      </fieldset>
      {!ok && (
        <p role="alert">
          {bi(
            'Enter whole days. Sales history 7–365, delivery 0–90, cover 1–180.',
            'पूरे दिन भरें। बिक्री 7–365, डिलीवरी 0–90, स्टॉक 1–180।',
          )}
        </p>
      )}
      <div role="status">
        {busy ? bi('Checking stock and prices…', 'स्टॉक और दरें देख रहे हैं…') : msg}
      </div>
      {out && s && (
        <>
          <p className="planPeriod">
            {bi('Net sales', 'शुद्ध बिक्री')} · {out.from} — {out.asOf} ·{' '}
            {bi('Live stock and open orders', 'मौजूदा स्टॉक और खुले ऑर्डर')}
          </p>
          {change !== 0 && (
            <p role="status">
              {bi(
                'Scenario applied to demand targets before allocating stock. Weekly sales show history.',
                'स्टॉक बाँटने से पहले माँग का लक्ष्य बदला है। साप्ताहिक बिक्री ऐतिहासिक है।',
              )}{' '}
              · {change > 0 ? '+' : ''}
              {change}%
            </p>
          )}
          {out.idle.length > 0 && (
            <details className="tradeHelp">
              <summary>
                {bi('Review idle stock first', 'पहले रुका स्टॉक जाँचें')} ·{' '}
                {out.idle.length}
              </summary>
              <p>
                {bi(
                  'No sales in this window. Check launches and seasonal stock before moving or discounting. Highest carrying value first.',
                  'इस अवधि में बिक्री नहीं। ट्रांसफ़र या छूट से पहले नए और मौसमी माल को जाँचें। अधिक मूल्य पहले।',
                )}
              </p>
              {[...out.idle]
                .sort((a, b) => b.value - a.value)
                .slice(0, 6)
                .map((r) => {
                  const moves = out.suggestions.filter(
                    (s) => s.item === r.item && s.from === r.site,
                  );
                  return (
                    <p key={r.site + r.item}>
                      <b>{r.sku}</b> · {r.code} · {units(r.qty)} ·{' '}
                      {rupees(r.value)} ·{' '}
                      {moves.length
                        ? moves
                            .map((m) => m.toCode + ' ← ' + units(m.qty))
                            .join(', ')
                        : bi('No transfer suggested', 'ट्रांसफ़र का सुझाव नहीं')}
                    </p>
                  );
                })}
            </details>
          )}
          <dl className="erpImportSummary">
            {[
              [
                bi('Priced lines before GST', 'दर वाली खरीद, GST से पहले'),
                s.buyLines === out.unpriced && s.buyLines > 0
                  ? '—'
                  : rupees(out.estimated),
              ],
              [bi('Lines to buy', 'खरीद की लाइनें'), s.buyLines],
              [bi('Missing rates', 'बिना दर'), out.unpriced],
              [bi('Transfers', 'ट्रांसफर'), s.transferLines],
              [bi('Idle at cost', 'पड़े माल की लागत'), rupees(s.idleValue)],
            ].map(([label, val]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{val}</dd>
              </div>
            ))}
          </dl>
          <div className="planHeading">
            <h4>{bi('Stock cover', 'स्टॉक कितने दिन चलेगा')}</h4>
            {out.forecasts.length > 0 && (
              <button type="button" onClick={() => exportCover(out)}>
                {bi('Export stock cover', 'स्टॉक अवधि डाउनलोड करें')}
              </button>
            )}
          </div>
          {adjust && (
            <div className="planEvidence">
              <strong>
                {bi('In-stock rate used', 'स्टॉक वाले दिनों की दर')} ·{' '}
                {
                  out.forecasts.filter((f) => f.rateDays < Number(windowDays))
                    .length
                }{' '}
                / {out.forecasts.length}
              </strong>
              <p>
                {bi(
                  'We count days with opening stock, a receipt or a sale for this size and colour. With fewer than 7 such days we use the full calendar. Check launches, store closures and late bills before buying.',
                  'हर साइज़ और रंग के लिए शुरुआती स्टॉक, आवक या बिक्री वाले दिन गिने हैं। ऐसे 7 से कम दिन होने पर पूरी अवधि ली है। खरीद से पहले नई लॉन्च, बंद दिन और देर से आए बिल जाँचें।',
                )}
              </p>
            </div>
          )}
          <p>
            {bi(
              'Days left uses physical stock and recent net sales. Check delivery dates on highlighted lines. Incoming warehouse stock still needs a transfer after receipt.',
              'बचे दिन मौजूदा स्टॉक और शुद्ध बिक्री से निकले हैं। चिह्नित लाइनों की डिलीवरी तारीख जाँचें। गोदाम में आने वाला माल मिलने के बाद ट्रांसफर करना होगा।',
            )}
          </p>
          <ForecastTable bi={bi} rows={out.forecasts} lead={Number(leadDays)} />
          <div className="planHeading">
            <h4>{bi('Purchases by vendor', 'विक्रेता के अनुसार खरीद')}</h4>
            {out.groups.length > 0 && (
              <button type="button" onClick={() => exportPlan(out)}>
                {bi('Export purchase plan', 'खरीद योजना डाउनलोड करें')}
              </button>
            )}
          </div>
          <p>
            {out.groups.length
              ? bi(
                  'Lowest active list rate per unit before GST. SKU rates override style rates for the same vendor. Missing rates are excluded. Confirm freight and delivery before ordering.',
                  'GST से पहले प्रति इकाई की सबसे कम लागू दर। एक विक्रेता के लिए SKU दर को स्टाइल दर पर प्राथमिकता है। बिना दर की लाइनें कुल में शामिल नहीं हैं। भाड़ा और डिलीवरी जाँचें।',
                )
              : bi(
                  'No purchase required for this selection.',
                  'इस चयन में खरीद की ज़रूरत नहीं है।',
                )}
          </p>
          {out.groups.map((g) => (
            <div className="planVendor" key={g.unit + g.vendor}>
              <div className="planHeading">
                <strong>
                  {entity(g.unit)} ·{' '}
                  {g.code ? g.code + ' · ' + g.name : missing}
                </strong>
                <strong>{g.total === null ? '—' : rupees(g.total)}</strong>
              </div>
              {g.lines.map((l) => {
                const best = l.offers[0];
                return (
                  <div className="planLine" key={l.item + l.toCode}>
                    <strong>
                      {l.sku} · {l.toCode}
                    </strong>
                    <span>
                      {units(l.qty)} {l.uom}
                      {best ? ' × ' + rupees(best.rate) : ''}
                    </span>
                    <span>
                      {best
                        ? basis(best.basis) + ' · ' + best.from
                        : bi('Request a quote', 'भाव पूछें')}
                    </span>
                    <strong>
                      {l.amount === null ? '—' : rupees(l.amount)}
                    </strong>
                    {l.offers.length > 1 && (
                      <details>
                        <summary>{bi('Compare rates', 'दरों की तुलना')}</summary>
                        {l.offers.map((o) => (
                          <div key={o.vendor}>
                            {o.code} · {o.name} · {rupees(o.rate)} ·{' '}
                            {basis(o.basis)} · {o.from}
                          </div>
                        ))}
                      </details>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
          <h4>{bi('Restock suggestions', 'रीस्टॉक सुझाव')}</h4>
          <PlanTable
            label={bi('Restock suggestions', 'रीस्टॉक सुझाव')}
            head={[
              'SKU',
              bi('Store', 'स्टोर'),
              bi('Sold a week', 'हफ़्ते की बिक्री'),
              bi('Days incl. inbound', 'आने वाले माल सहित दिन'),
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
              'No additional transfer or purchase suggested',
              'कोई अतिरिक्त ट्रांसफर या खरीद नहीं सुझाई गई',
            )}
          />
          {out.suggestions.length > 0 && (
            <button
              type="button"
              onClick={() =>
                csv(
                  'restock-suggestions.csv',
                  [
                    'SKU',
                    'Store',
                    'Sold per week',
                    'Days incl. inbound',
                    'From',
                    'Qty',
                  ],
                  out.suggestions.map((r) => [
                    safeCell(r.sku),
                    safeCell(r.toCode),
                    r.perWeek / 1000,
                    r.coverDays ?? '',
                    safeCell(r.fromCode ?? 'BUY'),
                    r.qty / 1000,
                  ]),
                )
              }
            >
              {bi('Download suggestions (CSV)', 'सुझाव डाउनलोड करें (CSV)')}
            </button>
          )}
          <h4>{bi('Idle stock', 'पड़ा हुआ स्टॉक')}</h4>
          <PlanTable
            label={bi('Idle stock', 'पड़ा हुआ स्टॉक')}
            head={[
              'SKU',
              bi('Store', 'स्टोर'),
              bi('Qty', 'मात्रा'),
              bi('Value at cost', 'लागत पर कीमत'),
            ]}
            rows={out.idle.map((r) => [
              r.sku,
              r.code,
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

function ForecastTable({
  bi,
  rows,
  lead,
}: {
  bi: Bi;
  rows: PurchasePlan['forecasts'];
  lead: number;
}) {
  const [search, find] = useState('');
  const [page, go] = useState(0);
  const size = 50;
  const labels = [
    'SKU',
    bi('Store', 'स्टोर'),
    bi('Days left', 'बचे दिन'),
    bi('Per week', 'प्रति सप्ताह'),
    bi('On hand', 'मौजूद'),
    bi('In transit', 'रास्ते में'),
    bi('Open PO', 'बाकी PO'),
    bi('Target', 'लक्ष्य'),
    bi('Move', 'भेजें'),
    bi('Due at warehouse', 'गोदाम में आने वाला'),
    bi('Buy', 'खरीदें'),
  ];
  const query = search.trim().toLowerCase();
  const matches = query
    ? rows.filter(
        (r) =>
          r.sku.toLowerCase().includes(query) ||
          r.code.toLowerCase().includes(query),
      )
    : rows;
  const start = page * size;
  if (!rows.length)
    return (
      <p>
        {bi(
          'No positive net sales for this selection.',
          'इस चयन में शुद्ध बिक्री शून्य या कम है।',
        )}
      </p>
    );
  const label = bi('Stock cover', 'स्टॉक कितने दिन चलेगा');
  return (
    <>
      {rows.length > size && (
        <div className="planHeading">
          <label>
            {bi('Search stock cover by SKU or store', 'SKU या स्टोर से स्टॉक खोजें')}
            <input
              type="search"
              value={search}
              onChange={(e) => {
                find(e.target.value);
                go(0);
              }}
            />
          </label>
          <button type="button" disabled={!page} onClick={() => go(page - 1)}>
            {bi('Previous', 'पिछला')}
          </button>
          <span role="status">
            {matches.length ? start + 1 : 0}–
            {Math.min(start + size, matches.length)} / {matches.length}
          </span>
          <button
            type="button"
            disabled={start + size >= matches.length}
            onClick={() => go(page + 1)}
          >
            {bi('Next', 'अगला')}
          </button>
        </div>
      )}
      <PlanTable
        label={label}
        head={labels}
        empty={bi('No matching stock.', 'कोई स्टॉक नहीं मिला।')}
        rows={matches.slice(start, start + size).map((f) => [
          <>
            {f.sku + ' · ' + f.uom}
            {f.size && (
              <small className="planTrace">
                {f.size} · {f.colour}
              </small>
            )}
          </>,
          f.code,
          f.daysLeft <= lead ? (
            <strong className="planAlert">
              {f.daysLeft} · {bi('Check', 'जाँचें')}
            </strong>
          ) : (
            f.daysLeft
          ),
          <>
            {units(f.perWeek)}
            {f.availableDays !== undefined && (
              <small className="planTrace">
                {f.availableDays} {bi('in stock', 'स्टॉक दिन')} · {f.rateDays}{' '}
                {bi('used', 'गिने')}
              </small>
            )}
          </>,
          units(f.onHand),
          units(f.inTransit),
          units(f.onOrder),
          <>
            {units(f.target)}
            {f.calendarTarget !== f.target && (
              <small className="planTrace">
                {bi('Calendar', 'सभी दिन')} {units(f.calendarTarget)}
              </small>
            )}
          </>,
          units(f.move),
          f.incoming.map((a) => a.code + ' × ' + units(a.qty)).join(', ') ||
            '—',
          units(f.buy),
        ])}
      />
    </>
  );
}

function PlanTable({ head, rows, ...rest }: ComponentProps<typeof Table>) {
  return (
    <div className="planForecast">
      <Table
        {...rest}
        head={head}
        rows={rows.map((row) =>
          row.map((v, i) => (
            <>
              <span aria-hidden="true">{head[i]}</span>
              {v}
            </>
          )),
        )}
      />
    </div>
  );
}
