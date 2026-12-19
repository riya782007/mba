'use client';

import { useEffect, useState } from 'react';

import { AccountRequestError } from './account/client';

// Cost sheet: cost per finished piece from its latest BOM (wastage
// included), the job charge and overheads; the RSP that a markup or margin
// gives, and the margin today's RSP leaves.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Bom = { id: string; item: string; sku: string; version: number };
type Sheet = {
  sku: string;
  bomVersion: number;
  lines: {
    material: string;
    sku: string;
    qtyPerPiece: number;
    unitCost: number | null;
    cost: number | null;
    source: 'stock' | 'lastReceipt' | null;
  }[];
  missing: string[];
  material: number;
  charge: number;
  overhead: number;
  landed: number;
  projected: { taxable: number; rate: number; rsp: number } | null;
  current: { rsp: number; taxable: number; marginBp: number } | null;
};

const rupees = (p: number) =>
  '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const pct = (bp: number) => (bp / 100).toFixed(2) + '%';

export function CostSheetCard({ bi, call }: { bi: Bi; call: Call }) {
  const [boms, setBoms] = useState<Bom[]>([]),
    [item, setItem] = useState(''),
    [mode, setMode] = useState<'markup' | 'margin'>('markup'),
    [percent, setPercent] = useState('100'),
    [overhead, setOverhead] = useState('0'),
    [sheet, setSheet] = useState<Sheet>(),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  useEffect(() => {
    void (async () => {
      try {
        const list = ((await call({ action: 'boms' })) as { boms: Bom[] }).boms;
        setBoms(list);
        setItem((cur) => cur || list[0]?.item || '');
      } catch {
        // The production screen above shows load errors.
      }
    })();
  }, [call]);
  const show = async () => {
    wait(true);
    say('');
    try {
      const bp = Math.round(Number(percent) * 100);
      setSheet(
        (await call({
          action: 'costSheet',
          item,
          pricing: mode === 'markup' ? { markupBp: bp } : { marginBp: bp },
          overheadPerPiece: Math.round(Number(overhead) * 100),
        })) as Sheet,
      );
    } catch (e) {
      setSheet(undefined);
      say(
        e instanceof AccountRequestError && e.code === 'BOM_NOT_FOUND'
          ? bi('This item has no BOM yet', 'इस आइटम का BOM अभी नहीं है')
          : e instanceof AccountRequestError
            ? e.code
            : 'LOAD_FAILED',
      );
    } finally {
      wait(false);
    }
  };
  return (
    <section
      className="nejCard erpImport"
      aria-busy={busy}
      onChange={() => {
        setSheet(undefined);
        say('');
      }}
    >
      <h3>{bi('Cost sheet', 'कॉस्ट शीट')}</h3>
      <p>
        {bi(
          'Cost of one finished piece from its latest BOM, wastage included, at the average cost of material in stock (or its last receipt), plus the job charge and your overheads. Then the RSP your markup or margin gives, with GST.',
          'BOM से एक तैयार पीस की लागत, वेस्टेज सहित, स्टॉक में माल की औसत लागत (या आखिरी खरीद) पर, साथ में जॉब चार्ज और आपके ओवरहेड। फिर आपके मार्कअप या मार्जिन से GST सहित RSP।',
        )}
      </p>
      {!boms.length ? (
        <p>
          {bi(
            'Save a BOM for a finished item first.',
            'पहले किसी तैयार आइटम का BOM सहेजें।',
          )}
        </p>
      ) : (
        <>
          <label>
            <span>{bi('Item to cost', 'किस आइटम की लागत')}</span>
            <select
              disabled={busy}
              value={item}
              onChange={(e) => setItem(e.target.value)}
            >
              {boms.map((b) => (
                <option key={b.id} value={b.item}>
                  {b.sku} · BOM v{b.version}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{bi('Price by', 'कीमत किससे')}</span>
            <select
              disabled={busy}
              value={mode}
              onChange={(e) => setMode(e.target.value as 'markup' | 'margin')}
            >
              <option value="markup">
                {bi('Markup on cost', 'लागत पर मार्कअप')}
              </option>
              <option value="margin">
                {bi('Margin on selling price', 'बिक्री कीमत पर मार्जिन')}
              </option>
            </select>
          </label>
          <label>
            <span>{bi('Percent', 'प्रतिशत')}</span>
            <input
              type="number"
              disabled={busy}
              required
              min={0}
              step={0.01}
              max={mode === 'margin' ? 99.99 : 1000}
              value={percent}
              onChange={(e) => setPercent(e.target.value)}
            />
          </label>
          <label>
            <span>{bi('Overheads per piece ₹', 'प्रति पीस ओवरहेड ₹')}</span>
            <input
              type="number"
              disabled={busy}
              required
              min={0}
              step={0.01}
              value={overhead}
              onChange={(e) => setOverhead(e.target.value)}
            />
          </label>
          {mode === 'margin' && Number(percent) >= 100 && (
            <p role="alert">
              {bi('Enter a margin below 100%', 'मार्जिन 100% से कम रखें')}
            </p>
          )}
          <div className="erpImportActions">
            <button
              type="button"
              className="primary"
              disabled={
                !item ||
                busy ||
                !/^\d+(?:\.\d{1,2})?$/.test(percent) ||
                Number(percent) > (mode === 'margin' ? 99.99 : 1000) ||
                !/^\d+(?:\.\d{1,2})?$/.test(overhead)
              }
              onClick={() => void show()}
            >
              {bi('Work out cost sheet', 'कॉस्ट शीट बनाएँ')}
            </button>
          </div>
        </>
      )}
      <p role="status" aria-live="polite">
        {msg}
      </p>
      {sheet && (
        <>
          <div
            className="gstTable"
            role="region"
            tabIndex={0}
            aria-label={bi('Materials per piece', 'प्रति पीस माल')}
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">{bi('Material', 'माल')}</th>
                  <th scope="col">{bi('Per piece', 'प्रति पीस')}</th>
                  <th scope="col">{bi('Unit cost', 'यूनिट लागत')}</th>
                  <th scope="col">{bi('Cost', 'लागत')}</th>
                </tr>
              </thead>
              <tbody>
                {sheet.lines.map((l) => (
                  <tr key={l.material}>
                    <td>{l.sku}</td>
                    <td>{(l.qtyPerPiece / 1000).toLocaleString('en-IN')}</td>
                    <td>
                      {l.unitCost === null
                        ? bi('No cost known', 'लागत पता नहीं')
                        : rupees(l.unitCost) +
                          (l.source === 'lastReceipt'
                            ? bi(' (last receipt)', ' (आखिरी खरीद)')
                            : '')}
                    </td>
                    <td>{l.cost === null ? '—' : rupees(l.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <dl className="erpImportSummary">
            <div>
              <dt>{bi('Material', 'माल')}</dt>
              <dd>{sheet.missing.length ? '—' : rupees(sheet.material)}</dd>
            </div>
            <div>
              <dt>{bi('Job charge', 'जॉब चार्ज')}</dt>
              <dd>{rupees(sheet.charge)}</dd>
            </div>
            <div>
              <dt>{bi('Overheads', 'ओवरहेड')}</dt>
              <dd>{rupees(sheet.overhead)}</dd>
            </div>
            <div>
              <dt>{bi('Cost per piece', 'प्रति पीस लागत')}</dt>
              <dd>{sheet.missing.length ? '—' : rupees(sheet.landed)}</dd>
            </div>
            {sheet.projected && (
              <div>
                <dt>
                  {bi(
                    `Projected RSP (GST ${pct(sheet.projected.rate)})`,
                    `अनुमानित RSP (GST ${pct(sheet.projected.rate)})`,
                  )}
                </dt>
                <dd>{rupees(sheet.projected.rsp)}</dd>
              </div>
            )}
            {sheet.current && !sheet.missing.length && (
              <div>
                <dt>
                  {bi(
                    `Margin at today's RSP ${rupees(sheet.current.rsp)}`,
                    `आज के RSP ${rupees(sheet.current.rsp)} पर मार्जिन`,
                  )}
                </dt>
                <dd>{pct(sheet.current.marginBp)}</dd>
              </div>
            )}
          </dl>
          {sheet.missing.length > 0 && (
            <p role="alert" className="erpWarn">
              {bi(
                `No cost known yet for ${sheet.missing.join(', ')}; receive it once to price this item.`,
                `${sheet.missing.join(', ')} की लागत अभी पता नहीं; इस आइटम की कीमत के लिए इसे एक बार खरीदें।`,
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}
