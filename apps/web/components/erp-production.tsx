'use client';

import { type ReactNode, useCallback, useEffect, useState } from 'react';

import { productionCheck } from '../lib/trade-review';

// ERP E6 production through job workers: BOM (with wastage), job orders,
// material issue and return, finished goods at landed cost, cancel, close.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Named = { id: string; code: string; name?: string; kind?: string };
type Found = { id: string; sku: string; style: string };
type Mat = {
  material: string;
  sku: string;
  required: number;
  issued: number;
  returned: number;
};
type Job = {
  id: string;
  docNo: string;
  date: string;
  status: string;
  version: number;
  qty: number;
  received: number;
  cancelled: number;
  rate: number;
  sku: string;
  jobber: string;
  wip: number;
  materials: Mat[] | null;
};
type Bom = {
  id: string;
  item: string;
  sku: string;
  version: number;
  chargePerPiece: number;
  lines: { material: string; perPiece: number; shrinkBp: number }[];
  materials: { id: string; sku: string }[] | null;
};

const rupees = (p: number | string) =>
  '₹' +
  (Number(p) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const qty = (m: number | string) => Number(m) / 1000;
const today = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};
const errText = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : 'SAVE_FAILED';

function L({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label>
      <span>{label}</span>
      {children}
    </label>
  );
}

function Pick({
  bi,
  call,
  label,
  pick,
}: {
  bi: Bi;
  call: Call;
  label: string;
  pick: (f: Found) => void;
}) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Found[]>([]);
  return (
    <>
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={q}
        onChange={(e) => {
          const t = e.target.value;
          setQ(t);
          if (t.trim().length < 2) return setHits([]);
          void call({ action: 'lookup', q: t.trim() })
            .then((r) => setHits((r as { items: Found[] }).items))
            .catch(() => setHits([]));
        }}
      />
      {hits.length > 0 && (
        <div className="nejList posHits">
          {hits.map((h) => (
            <button
              type="button"
              className="erpRow"
              key={h.id}
              onClick={() => (pick(h), setQ(''), setHits([]))}
            >
              <b>{h.sku}</b>
              <span>{h.style}</span>
            </button>
          ))}
        </div>
      )}
      {!hits.length && q.trim().length >= 2 && (
        <p className="erpEmpty">{bi('No match.', 'कोई मिलान नहीं।')}</p>
      )}
    </>
  );
}

export function ProductionTab({
  bi,
  units,
  sites,
  vendors,
  call,
}: {
  bi: Bi;
  units: Named[];
  sites: Named[];
  vendors: Named[];
  call: Call;
}) {
  const [promise, setPromise] = useState('');
  const [jobs, setJobs] = useState<Job[]>([]);
  const [boms, setBoms] = useState<Bom[]>([]);
  const [msg, say] = useState('');
  const [open, setOpen] = useState('');
  const [finished, setFinished] = useState<Found | null>(null);
  const [lines, setLines] = useState<
    { material: string; sku: string; per: string; waste: string }[]
  >([]);
  const [jobItem, setJobItem] = useState<Found | null>(null);
  const [amount, setAmount] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    try {
      setJobs(((await call({ action: 'jobs' })) as { jobs: Job[] }).jobs);
      setBoms(((await call({ action: 'boms' })) as { boms: Bom[] }).boms);
    } catch (e) {
      say(errText(e));
    }
  }, [call]);
  useEffect(() => {
    void load();
  }, [load]);
  const run = async (body: Record<string, unknown>, ok: string) => {
    try {
      const r = (await call(body)) as Record<string, unknown>;
      say(ok + (r.docNo ? ' · ' + String(r.docNo) : ''));
      await load();
      return r;
    } catch (e) {
      say(errText(e));
      return null;
    }
  };
  const cur = jobs.find((j) => j.id === open);
  const forecast = cur && productionCheck(cur, today(), promise);
  const pendingPieces = cur ? qty(cur.qty - cur.received - cur.cancelled) : 0;
  const n = (k: string) => Number(amount[k] || 0);

  return (
    <div className="nejGrid">
      <section className="nejList">
        {msg && (
          <p role="status" className="erpEmpty">
            {msg}
          </p>
        )}
        {!jobs.length && (
          <p className="erpEmpty">
            {bi('No job orders yet.', 'अभी कोई जॉब ऑर्डर नहीं।')}
          </p>
        )}
        {jobs.map((j) => (
          <div className="erpRow" key={j.id}>
            <b>
              {j.docNo} · {j.sku}
            </b>
            <span>{j.jobber}</span>
            <span>
              {qty(j.received)}/{qty(j.qty)} {bi('in', 'प्राप्त')}
              {j.cancelled
                ? ` · ${qty(j.cancelled)} ${bi('cancelled', 'रद्द')}`
                : ''}
            </span>
            <span>
              {bi('At job worker', 'जॉब वर्कर के पास')} {rupees(j.wip)}
            </span>
            <span>
              {j.status === 'open' ? (
                <button
                  type="button"
                  onClick={() => (setOpen(j.id), setAmount({}), setPromise(''))}
                >
                  {bi('Work on it', 'काम करें')}
                </button>
              ) : (
                bi('Closed', 'बंद')
              )}
            </span>
          </div>
        ))}
      </section>

      {cur && (
        <section className="nejCard">
          <h3>
            {cur.docNo} · {cur.sku} · {bi('pending', 'बाकी')} {pendingPieces}
          </h3>
          <details className="tradeHelp">
            <summary>
              {bi(
                'Check delivery risk and material use',
                'डिलीवरी जोखिम और उपयोग जाँचें',
              )}
            </summary>
            <label>
              {bi('Promised date for this check', 'इस जाँच की तय तारीख')}
              <input
                type="date"
                min={cur.date}
                value={promise}
                onChange={(e) => setPromise(e.target.value)}
              />
            </label>
            {forecast && (
              <p role="status">
                <b>
                  {forecast.late
                    ? bi('Delay risk', 'देरी का जोखिम')
                    : forecast.eta === null
                      ? bi('Insufficient history', 'पर्याप्त इतिहास नहीं')
                      : bi(
                          'Within target at current pace',
                          'मौजूदा गति पर समय में',
                        )}
                </b>{' '}
                ·{' '}
                {forecast.eta === null
                  ? bi('No daily rate yet', 'दैनिक दर नहीं मिली')
                  : bi('Estimated days remaining', 'अनुमानित शेष दिन') +
                    ' ' +
                    forecast.eta}{' '}
                ·{' '}
                {bi(
                  'Based on receipts since the job date. Check with the worker.',
                  'जॉब की तारीख से प्राप्ति पर अनुमान। कारीगर से जाँचें।',
                )}
              </p>
            )}
            <small>
              {bi(
                'Net issued minus planned BOM including allowance. Extra issue may still be in progress or returnable.',
                'शुद्ध निकासी में से वेस्टेज सहित BOM घटाया। अतिरिक्त माल प्रक्रिया में या वापसी योग्य हो सकता है।',
              )}
            </small>
            {cur.materials?.map((m) => {
              const extra = m.issued - m.returned - m.required;
              return (
                <p key={m.material}>
                  {m.sku} · {bi('Variance', 'अंतर')} {qty(extra)}{' '}
                  {m.required > 0
                    ? '(' + ((100 * extra) / m.required).toFixed(1) + '%)'
                    : ''}{' '}
                  {extra > 0 && (
                    <strong>{bi('Check excess', 'अतिरिक्त जाँचें')}</strong>
                  )}
                </p>
              );
            })}
          </details>
          <h4>{bi('Material', 'सामग्री')}</h4>
          {(cur.materials ?? []).map((m) => {
            const out = qty(m.issued - m.returned);
            const canIssue = Math.max(qty(m.required) - out, 0);
            return (
              <div className="posLine" key={m.material}>
                <b>
                  {m.sku}
                  <small>
                    {bi('needed', 'ज़रूरत')} {qty(m.required)} ·{' '}
                    {bi('with job worker', 'जॉब वर्कर के पास')} {out}
                  </small>
                </b>
                <input
                  aria-label={bi('Quantity for', 'मात्रा') + ' ' + m.sku}
                  type="number"
                  min={0}
                  step="0.001"
                  value={amount[m.material] ?? ''}
                  placeholder={String(canIssue)}
                  onChange={(e) =>
                    setAmount((a) => ({ ...a, [m.material]: e.target.value }))
                  }
                />
                <span />
                <span />
              </div>
            );
          })}
          <div className="erpFilters">
            <button
              type="button"
              onClick={() =>
                void run(
                  {
                    action: 'jobIssue',
                    job: cur.id,
                    date: today(),
                    lines: (cur.materials ?? [])
                      .map((m) => ({
                        material: m.material,
                        qty: Math.round(
                          (amount[m.material]
                            ? n(m.material)
                            : Math.max(
                                qty(m.required) - qty(m.issued - m.returned),
                                0,
                              )) * 1000,
                        ),
                      }))
                      .filter((l) => l.qty > 0),
                  },
                  bi('Material issued', 'सामग्री दी गई'),
                ).then(() => setAmount({}))
              }
            >
              {bi('Issue to job worker', 'जॉब वर्कर को दें')}
            </button>
            <button
              type="button"
              disabled={!(cur.materials ?? []).some((m) => n(m.material) > 0)}
              onClick={() =>
                void run(
                  {
                    action: 'jobReturn',
                    job: cur.id,
                    date: today(),
                    lines: (cur.materials ?? [])
                      .filter((m) => n(m.material) > 0)
                      .map((m) => ({
                        material: m.material,
                        qty: Math.round(n(m.material) * 1000),
                      })),
                  },
                  bi('Material back in store', 'सामग्री वापस स्टोर में'),
                ).then(() => setAmount({}))
              }
            >
              {bi('Material returned', 'सामग्री लौटाई')}
            </button>
          </div>
          <h4>{bi('Finished pieces', 'तैयार पीस')}</h4>
          <L label={bi('Pieces', 'पीस')}>
            <input
              type="number"
              min={1}
              max={pendingPieces}
              value={amount.pieces ?? ''}
              onChange={(e) =>
                setAmount((a) => ({ ...a, pieces: e.target.value }))
              }
            />
          </L>
          <div className="erpFilters">
            <button
              type="button"
              className="primary"
              disabled={!(n('pieces') > 0)}
              onClick={() =>
                void run(
                  {
                    action: 'jobReceive',
                    job: cur.id,
                    date: today(),
                    pieces: n('pieces'),
                  },
                  bi('Received at landed cost', 'लैंडेड लागत पर प्राप्त'),
                ).then(() => setAmount({}))
              }
            >
              {bi('Receive', 'प्राप्त करें')}
            </button>
            <button
              type="button"
              disabled={!(n('pieces') > 0)}
              onClick={() =>
                void run(
                  {
                    action: 'jobCancel',
                    job: cur.id,
                    version: cur.version,
                    date: today(),
                    pieces: n('pieces'),
                  },
                  bi(
                    'Pieces cancelled; collect the spare material',
                    'पीस रद्द; बची सामग्री वापस लें',
                  ),
                ).then(() => setAmount({}))
              }
            >
              {bi('Cancel pieces', 'पीस रद्द करें')}
            </button>
            <button
              type="button"
              onClick={() =>
                void run(
                  {
                    action: 'jobClose',
                    job: cur.id,
                    version: cur.version,
                    date: today(),
                  },
                  bi('Job closed', 'जॉब बंद'),
                ).then(() => setOpen(''))
              }
            >
              {bi('Close job', 'जॉब बंद करें')}
            </button>
          </div>
          <p className="erpEmpty">
            {bi(
              'Closing writes off any material still with the job worker as production wastage.',
              'बंद करने पर जॉब वर्कर के पास बची सामग्री उत्पादन वेस्टेज में चली जाती है।',
            )}
          </p>
        </section>
      )}

      <form
        className="nejCard"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const g = (k: string) => String(f.get(k) ?? '');
          void run(
            {
              action: 'jobOrder',
              unit: g('unit'),
              site: g('site'),
              jobber: g('jobber'),
              item: jobItem?.id,
              date: g('date'),
              pieces: Number(g('pieces')),
              ...(g('rate')
                ? { rate: Math.round(Number(g('rate')) * 100) }
                : {}),
            },
            bi('Job order saved', 'जॉब ऑर्डर सहेजा गया'),
          ).then((r) => r && setJobItem(null));
        }}
      >
        <h3>{bi('New job order', 'नया जॉब ऑर्डर')}</h3>
        <L label={bi('Legal entity', 'कानूनी इकाई')}>
          <select name="unit">
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code}
              </option>
            ))}
          </select>
        </L>
        <L
          label={bi('Material from / goods back to', 'सामग्री कहाँ से / माल कहाँ')}
        >
          <select name="site">
            {sites
              .filter((s) => s.kind !== 'unmanaged')
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name}
                </option>
              ))}
          </select>
        </L>
        <L label={bi('Job worker', 'जॉब वर्कर')}>
          <select name="jobber">
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.code} · {v.name}
              </option>
            ))}
          </select>
        </L>
        {jobItem ? (
          <p>
            <b>{jobItem.sku}</b>{' '}
            <button type="button" onClick={() => setJobItem(null)}>
              {bi('Change', 'बदलें')}
            </button>
          </p>
        ) : (
          <Pick
            bi={bi}
            call={call}
            label={bi('Item to make', 'बनाने वाला आइटम')}
            pick={setJobItem}
          />
        )}
        <L label={bi('Pieces', 'पीस')}>
          <input name="pieces" type="number" min={1} required />
        </L>
        <L
          label={bi(
            'Job charge per piece ₹ (blank = from BOM)',
            'प्रति पीस जॉब चार्ज ₹ (खाली = BOM से)',
          )}
        >
          <input name="rate" type="number" min={0} step="0.01" />
        </L>
        <L label={bi('Date', 'तारीख')}>
          <input name="date" type="date" defaultValue={today()} required />
        </L>
        <button className="primary" disabled={!jobItem || !vendors.length}>
          {bi('Save job order', 'जॉब ऑर्डर सहेजें')}
        </button>
      </form>

      <form
        className="nejCard"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void run(
            {
              action: 'bom',
              item: finished?.id,
              chargePerPiece: Math.round(Number(f.get('charge') || 0) * 100),
              lines: lines.map((l) => ({
                material: l.material,
                perPiece: Math.round(Number(l.per) * 1000),
                shrinkBp: Math.round(Number(l.waste || 0) * 100),
              })),
            },
            bi('BOM saved as a new version', 'BOM नए वर्शन में सहेजा गया'),
          ).then((r) => r && (setFinished(null), setLines([])));
        }}
      >
        <h3>{bi('Bill of materials', 'सामग्री सूची (BOM)')}</h3>
        {boms.map((b) => (
          <p key={b.id}>
            <b>{b.sku}</b> v{b.version} · {b.lines.length}{' '}
            {bi('materials', 'सामग्री')} · {rupees(b.chargePerPiece)}/
            {bi('piece', 'पीस')}
          </p>
        ))}
        {finished ? (
          <p>
            <b>{finished.sku}</b>{' '}
            <button type="button" onClick={() => setFinished(null)}>
              {bi('Change', 'बदलें')}
            </button>
          </p>
        ) : (
          <Pick
            bi={bi}
            call={call}
            label={bi('Finished item', 'तैयार आइटम')}
            pick={setFinished}
          />
        )}
        <Pick
          bi={bi}
          call={call}
          label={bi('Add material', 'सामग्री जोड़ें')}
          pick={(f) =>
            setLines((v) => [
              ...v,
              { material: f.id, sku: f.sku, per: '1', waste: '' },
            ])
          }
        />
        <div className="erpLines">
          {lines.map((l, i) => (
            <div className="erpLine" key={l.material}>
              <b>{l.sku}</b>
              <input
                aria-label={bi('Per piece', 'प्रति पीस')}
                type="number"
                min={0.001}
                step="0.001"
                value={l.per}
                onChange={(e) =>
                  setLines((v) =>
                    v.map((x, j) =>
                      j === i ? { ...x, per: e.target.value } : x,
                    ),
                  )
                }
              />
              <input
                aria-label={bi('Wastage %', 'वेस्टेज %')}
                placeholder={bi('Waste %', 'वेस्टेज %')}
                type="number"
                min={0}
                max={99}
                step="0.5"
                value={l.waste}
                onChange={(e) =>
                  setLines((v) =>
                    v.map((x, j) =>
                      j === i ? { ...x, waste: e.target.value } : x,
                    ),
                  )
                }
              />
              <button
                type="button"
                aria-label={bi('Remove', 'हटाएँ')}
                onClick={() => setLines((v) => v.filter((_, j) => j !== i))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <L label={bi('Job charge per piece (₹)', 'प्रति पीस जॉब चार्ज (₹)')}>
          <input name="charge" type="number" min={0} step="0.01" />
        </L>
        <button className="primary" disabled={!finished || !lines.length}>
          {bi('Save BOM', 'BOM सहेजें')}
        </button>
      </form>
    </div>
  );
}
