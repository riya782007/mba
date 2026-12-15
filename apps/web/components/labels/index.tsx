'use client';
import './workspace.css';

import {
  actions,
  blankProduct,
  buildLabelBitmapJob,
  expandJobs,
  isWebSerialSupported,
  type Job,
  type LabelCommand,
  LabelView,
  layout,
  listQzPrinters,
  normalize,
  printDocument,
  printQzTSPL,
  PrintSheet,
  printWebSerialTSPL,
  profile,
  rackCode,
  roles,
  runBatches,
  settings,
} from '@mba/labels';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { z } from 'zod';

import { accountRequest, AccountRequestError } from '../account/client';
import { ThemeToggle } from '../theme-toggle';
import {
  type Batch,
  compress,
  confirmed,
  empty,
  fields,
  fresh,
  fromRead,
  id,
  money,
  rupees,
  sampleDemoBill,
  type State,
  summary,
} from './model';

const tabs = ['purchase', 'queue', 'quick', 'settings'] as const;
type Tab = (typeof tabs)[number];
const frame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
export function Workspace({ org }: { org: string }) {
  const t = useTranslations('labels'),
    locale = useLocale();
  const bi = (en: string, hi: string) => (locale === 'hi' ? hi : en);
  const [tab, go] = useState<Tab>('purchase'),
    [state, set] = useState<State>(),
    [busy, wait] = useState(false),
    [notice, say] = useState(''),
    [counter, choose] = useState('Main');
  const [data, edit] = useState(fresh),
    [photo, show] = useState(''),
    [kept, retain] = useState(false),
    [expected, count] = useState(''),
    [bulk, paste] = useState(''),
    [draft, resume] = useState<{ id: string; version: number }>();
  const [printers, found] = useState<string[]>([]),
    [print, spool] = useState<{
      cfg: ReturnType<typeof layout>;
      jobs: Job[];
    }>(),
    [receipt, book] = useState<{ pieces: number; stickers: number }>();
  const api = useCallback(
    (input: LabelCommand) =>
      accountRequest('/api/me/labels/' + org, 'POST', input),
    [org],
  );
  const refresh = useCallback(
    async (before?: string) => {
      const next = (await api({ action: 'view', counter, before })) as State;
      set(next);
      return next;
    },
    [api, counter],
  );
  useEffect(() => {
    set(undefined);
    void refresh()
      .then((s) => {
        if (!s.can.save && !s.can.read) go(s.can.print ? 'queue' : 'settings');
      })
      .catch(() => say(t('locked')));
  }, [refresh, t]);
  async function work(fn: () => Promise<void>) {
    if (busy) return;
    wait(true);
    say('');
    try {
      await fn();
    } catch (error) {
      const code = error instanceof AccountRequestError ? error.code : '';
      if (/^AI_(?:OPENAI|GEMINI|GROQ)/.test(code)) {
        say(t('noAI') + ' ' + code.slice(3).replaceAll('_', ', '));
        return;
      }
      say(
        t(
          code === 'DUPLICATE_BILL'
            ? 'duplicate'
            : code === 'VERSION_CONFLICT'
              ? 'conflict'
              : code.startsWith('AI_') || code === 'STORAGE_UNAVAILABLE'
                ? 'noAI'
                : code === 'FORBIDDEN' || code === 'feature_locked'
                  ? 'locked'
                  : code === 'BILL_MISMATCH'
                    ? 'mismatch'
                    : 'invalid',
        ),
      );
    } finally {
      wait(false);
    }
  }
  const bar = (
    <header>
      <a href="/plans">New Era Jewels</a>
      <span>{state?.shop}</span>
      <a
        href={
          '/' +
          (locale === 'hi' ? 'en' : 'hi') +
          '/labels?shop=' +
          encodeURIComponent(org)
        }
      >
        {locale === 'hi' ? 'EN' : 'हिंदी'}
      </a>
      <ThemeToggle initialTheme="light" />
    </header>
  );
  if (!state)
    return (
      <main className="labels">
        {bar}
        <p role="status">{notice || t('working')}</p>
      </main>
    );
  const { can, device, config, shop, version } = state;
  const cfg = layout(shop, device.profile),
    review = summary(data, state.margin);
  function form(fn: (f: FormData) => Promise<void>) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void work(() => fn(f));
    };
  }
  const act = async (input: LabelCommand) => {
    await api(input);
    await refresh();
    say(t('saved'));
  };
  async function send(job: Batch) {
    const answer = z
      .object({ from: z.number(), to: z.number(), profile })
      .parse(await api({ action: 'claim', id: job.id, version: job.version }));
    const jobs = expandJobs(job.snapshot)
      .slice(answer.from, answer.to)
      .map((j, i) => ({ ...j, copies: 1, labelIndex: answer.from + i }));
    const cfg = layout(shop, answer.profile);
    try {
      if (cfg.qzPrinter)
        await printQzTSPL(cfg.qzPrinter, await buildLabelBitmapJob(cfg, jobs));
      else {
        flushSync(() => spool({ cfg, jobs }));
        await printDocument(document, frame);
      }
    } catch {
      say(t('warn'));
    } finally {
      spool(undefined);
      await refresh();
    }
  }
  const reset = () => {
    edit(fresh());
    show('');
    count('');
    resume(undefined);
    book(undefined);
    paste('');
    say('');
  };
  const d = device.profile;
  const enabled = {
    purchase: can.read || can.save,
    queue: can.print,
    quick: can.print,
    settings: can.design || can.owner,
  };
  return (
    <main className="labels">
      {bar}
      <div className="labelTabs">
        <nav>
          {tabs
            .filter((k) => enabled[k])
            .map((k) => (
              <button
                key={k}
                aria-pressed={tab === k}
                onClick={() => {
                  go(k);
                  say('');
                }}
              >
                {t(k)}
              </button>
            ))}
        </nav>
        <form
          onSubmit={form(async (f) =>
            choose(String(f.get('counter')).trim() || counter),
          )}
        >
          <label>
            {t('counter')}{' '}
            <input
              key={counter}
              name="counter"
              maxLength={80}
              defaultValue={counter}
            />
          </label>
          <button aria-label={t('change')}>
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M3 12h18m-8-7 7 7-7 7" />
            </svg>
          </button>
        </form>
      </div>
      {(busy || notice) && (
        <p className="labelStatus" role="status">
          {busy ? t('working') : notice}
        </p>
      )}
      <fieldset disabled={busy}>
        {tab === 'purchase' && enabled.purchase && (
          <div className="billSplit">
            <aside>
              <h1>{t('photo')}</h1>
              <p>{t('guide')}</p>
              {can.read && (
                <>
                  <label className="upload">
                    {photo ? (
                      <img
                        alt={t('photo')}
                        src={photo}
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span aria-hidden="true">＋</span>
                    )}
                    {t('upload')}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f)
                          void work(async () => {
                            const src = await compress(f);
                            show(src);
                            retain(false);
                            edit({ ...data, photo: undefined });
                            book(undefined);
                          });
                      }}
                    />
                  </label>
                  <div className="flexLine">
                    <label>
                      {t('rows')}
                      <input
                        type="number"
                        min="0"
                        max="250"
                        value={expected}
                        placeholder="—"
                        onChange={(e) => count(e.target.value)}
                      />
                    </label>
                    <button
                      className="strong"
                      disabled={!photo && !data.photo}
                      onClick={() =>
                        void work(async () => {
                          const ref =
                            data.photo ??
                            id.parse(
                              await api({
                                action: 'upload',
                                data: photo.split(',')[1] ?? '',
                              }),
                            ).id;
                          edit({ ...data, photo: ref });
                          const response = await api({
                            action: 'read',
                            id: ref,
                            expected: Number(expected),
                          });
                          const bill = fromRead(response, ref, data.rack);
                          edit(bill);
                          const lineCount = z
                            .object({ lineCount: z.number().nullish() })
                            .parse(response).lineCount;
                          if (!expected && lineCount && lineCount <= 250)
                            count(String(lineCount));
                          if (Number(expected) > bill.lines.length)
                            say(t('incomplete'));
                        })
                      }
                    >
                      {t('read')}
                    </button>
                  </div>
                  <p>{t('policy')}</p>
                  {can.owner && data.photo && (
                    <label className="check">
                      <input
                        type="checkbox"
                        key={data.photo}
                        checked={kept}
                        onChange={(e) => {
                          const keep = e.target.checked;
                          if (data.photo)
                            void work(async () => {
                              await act({
                                action: 'keep',
                                id: data.photo ?? '',
                                keep,
                              });
                              retain(keep);
                            });
                        }}
                      />
                      {t('keep')}
                    </label>
                  )}
                </>
              )}
              {state.draft && !draft && (
                <button
                  onClick={() => {
                    const d = state.draft;
                    if (d) {
                      resume(d);
                      const { expected: rows, ...saved } = d.payload;
                      edit(saved);
                      show('');
                      retain(false);
                      count(rows ? String(rows) : '');
                      book(undefined);
                      if (d.payload.photo)
                        void work(async () => {
                          const ref = z
                            .object({ url: z.url(), keep: z.boolean() })
                            .parse(
                              await api({
                                action: 'photo',
                                id: d.payload.photo ?? '',
                              }),
                            );
                          retain(ref.keep);
                          show(ref.url);
                        });
                    }
                  }}
                >
                  {t('resume')}
                </button>
              )}
              {state.stock.length > 0 && (
                <section>
                  <h3>{t('stock')}</h3>
                  {state.stock.map((v) => (
                    <p key={v.sku + v.rack}>
                      {v.name} · {v.rack} <b>{v.pieces}</b>
                    </p>
                  ))}
                </section>
              )}
            </aside>
            <div className="billContent">
              <div className="flexLine">
                <h2>{t('lines')}</h2>
                <button
                  type="button"
                  onClick={() => {
                    const existingRack = state.racks[0]?.code;
                    if (existingRack) {
                      edit(sampleDemoBill(existingRack));
                      show('');
                      paste('');
                      book(undefined);
                      count('4');
                      say(
                        bi(
                          `Sample jewellery bill loaded into rack ${existingRack} — ready to Save purchase & print.`,
                          `सैंपल ज्वेलरी बिल रैक ${existingRack} में लोड हुआ — अब सेव व प्रिंट करें।`,
                        ),
                      );
                      return;
                    }
                    if (!can.design) {
                      edit(sampleDemoBill(''));
                      show('');
                      paste('');
                      book(undefined);
                      count('4');
                      say(
                        bi(
                          'Sample bill loaded — ask the shop owner to create a rack in Settings before saving.',
                          'सैंपल बिल लोड हुआ — सेव करने से पहले मालिक से सेटिंग्स में एक रैक जोड़ने के लिए कहें।',
                        ),
                      );
                      return;
                    }
                    void work(async () => {
                      await api({ action: 'rack', code: 'MAIN' });
                      const next = await refresh();
                      const rack = next.racks[0]?.code ?? 'MAIN';
                      edit(sampleDemoBill(rack));
                      show('');
                      paste('');
                      book(undefined);
                      count('4');
                      say(
                        bi(
                          `Created rack ${rack} and loaded sample bill — ready to Save purchase & print.`,
                          `रैक ${rack} बन गया और सैंपल बिल लोड हो गया — अब सेव व प्रिंट करें।`,
                        ),
                      );
                    });
                  }}
                >
                  {bi('Load sample bill (60s demo)', 'सैंपल बिल लोड करें (डेमो)')}
                </button>
                <button
                  onClick={() => {
                    if (
                      (!data.bill &&
                        !data.supplier &&
                        !photo &&
                        !data.lines.some((x) => x.name)) ||
                      window.confirm(t('confirmNew'))
                    )
                      reset();
                  }}
                >
                  {t('new')}
                </button>
              </div>
              <div className="billGrid">
                {(['supplier', 'bill', 'date'] as const).map((k) => (
                  <label key={k}>
                    {t(k)}
                    <input
                      value={data[k]}
                      list={k === 'supplier' ? 'suppliers' : undefined}
                      type={k === 'date' ? 'date' : 'text'}
                      onChange={(e) => edit({ ...data, [k]: e.target.value })}
                    />
                  </label>
                ))}
                <datalist id="suppliers">
                  {state.suppliers.map((s) => (
                    <option key={s.name}>{s.name}</option>
                  ))}
                </datalist>
                <label>
                  {t('rack')}
                  <select
                    value={data.rack}
                    onChange={(e) => edit({ ...data, rack: e.target.value })}
                  >
                    <option value="">{t('select')}</option>
                    {state.racks.map((r) => (
                      <option key={r.code}>{r.code}</option>
                    ))}
                  </select>
                </label>
              </div>
              {!state.racks.length && can.design && (
                <button onClick={() => go('settings')}>{t('addRack')}</button>
              )}
              <p>{t('protect')}</p>
              {data.lines.map((line, i) => {
                const result = review?.lines[i];
                const update = (k: string, v: string) =>
                  edit({
                    ...data,
                    lines: data.lines.map((l, j) =>
                      j === i ? { ...l, [k]: v } : l,
                    ),
                  });
                const supplier = state.suppliers.find(
                  (s) => normalize(s.name) === normalize(data.supplier),
                );
                const prior = supplier?.defaults[normalize(line.name)];
                return (
                  <section key={i} className="reviewRow">
                    <div className="billGrid">
                      {fields.map((k) => (
                        <label key={k}>
                          {t(k)}
                          {k === 'unit' ? (
                            <select
                              value={line[k]}
                              onChange={(e) => update(k, e.target.value)}
                            >
                              <option value="">{t('select')}</option>
                              {(
                                ['piece', 'packet', 'dozen', 'box'] as const
                              ).map((u) => (
                                <option value={u} key={u}>
                                  {t(u)}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              value={line[k]}
                              inputMode={
                                ['sr', 'name', 'article', 'colour'].includes(k)
                                  ? 'text'
                                  : 'decimal'
                              }
                              placeholder={
                                k === 'stickers'
                                  ? String(result?.stickers ?? '')
                                  : k === 'rate'
                                    ? rupees(result?.rate)
                                    : k === 'pack' && line.unit === 'dozen'
                                      ? '12'
                                      : ''
                              }
                              onChange={(e) => update(k, e.target.value)}
                            />
                          )}
                        </label>
                      ))}
                      <button
                        aria-label={t('remove')}
                        disabled={data.lines.length === 1}
                        onClick={() =>
                          edit({
                            ...data,
                            lines: data.lines.filter((_, j) => i !== j),
                          })
                        }
                      >
                        ×
                      </button>
                    </div>
                    {typeof prior === 'number' && !line.pack && (
                      <button onClick={() => update('pack', String(prior))}>
                        {t('pack')} · {prior}
                      </button>
                    )}
                    {result && (
                      <p>
                        {result.pieces} {t('pieces')} · ₹
                        {rupees(result.unitCost)} / {t('piece')} ·{' '}
                        {t(result.calculated ? 'auto' : 'explicit')} ₹
                        {rupees(result.rate)} · {result.stickers}{' '}
                        {t('stickers')} {result.mismatch && '⚠'}
                      </p>
                    )}
                  </section>
                );
              })}
              <div className="flexLine">
                <button
                  onClick={() =>
                    edit({ ...data, lines: [...data.lines, empty] })
                  }
                >
                  ＋ {t('add')}
                </button>
                <details>
                  <summary>{t('bulk')}</summary>
                  <textarea
                    aria-label={t('bulk')}
                    value={bulk}
                    onChange={(e) => paste(e.target.value)}
                  />
                  <button
                    onClick={() => {
                      const sizes = bulk.trim().split(/[\s,]+/);
                      if (
                        sizes.length !== data.lines.length ||
                        sizes.some(
                          (v, i) =>
                            !/^\d{1,5}$/.test(v) ||
                            Number(v) < 1 ||
                            (data.lines[i]?.unit === 'dozen' &&
                              Number(v) !== 12),
                        )
                      )
                        return say(t('invalid'));
                      edit({
                        ...data,
                        lines: data.lines.map((l, i) => ({
                          ...l,
                          pack: sizes[i] ?? '',
                        })),
                      });
                      say('');
                    }}
                  >
                    {t('apply')}
                  </button>
                </details>
              </div>
              <div className="billGrid totals">
                {(['tax', 'freight', 'total'] as const).map((k) => (
                  <label key={k}>
                    {t(k)}
                    <input
                      inputMode="decimal"
                      value={data[k]}
                      placeholder="0.00"
                      onChange={(e) => edit({ ...data, [k]: e.target.value })}
                    />
                  </label>
                ))}
                <label>
                  {t('payable')}
                  <b>₹{rupees(review?.payable) || '—'}</b>
                </label>
              </div>
              {review && review.stickers > 5000 && (
                <p role="alert">{t('tooMany')}</p>
              )}
              {Number(expected) > 0 &&
                Number(expected) !== data.lines.length && (
                  <p role="alert">{t('missingRows')}</p>
                )}
              {review?.mismatch ? (
                <p role="alert">{t('mismatch')}</p>
              ) : review && !review.input ? (
                !data.rack.trim() ? (
                  <p role="alert">
                    {bi(
                      'Select or create a storage Rack above before saving.',
                      'सेव करने से पहले ऊपर एक रैक (Rack) चुनें या बनाएं।',
                    )}{' '}
                    {!state.racks.length && can.design && (
                      <button
                        type="button"
                        onClick={() =>
                          void work(async () => {
                            await api({ action: 'rack', code: 'MAIN' });
                            const next = await refresh();
                            const rack = next.racks[0]?.code ?? 'MAIN';
                            edit((prev) => ({ ...prev, rack }));
                            say(
                              bi(
                                `Rack ${rack} created and selected — ready to Save purchase & print.`,
                                `रैक ${rack} बन गया और चुना गया — अब सेव व प्रिंट के लिए तैयार है।`,
                              ),
                            );
                          })
                        }
                      >
                        {bi('Create MAIN rack', 'MAIN रैक बनाएं')}
                      </button>
                    )}
                  </p>
                ) : !data.supplier.trim() ||
                  !data.bill.trim() ||
                  !data.date.trim() ? (
                  <p role="alert">
                    {bi(
                      'Fill Supplier, Bill number, and Date above to enable saving.',
                      'सेव करने के लिए ऊपर सप्लायर, बिल नंबर और तारीख भरें।',
                    )}
                  </p>
                ) : (
                  <p role="alert">{t('incomplete')}</p>
                )
              ) : !review && data.supplier ? (
                <p role="alert">{t('incomplete')}</p>
              ) : null}
              <div className="flexLine">
                {can.read && (
                  <button
                    onClick={() =>
                      void work(async () => {
                        resume(
                          id.extend({ version: z.number() }).parse(
                            await api({
                              action: 'draft',
                              id: draft?.id,
                              version: draft?.version ?? 0,
                              payload: { ...data, expected: Number(expected) },
                            }),
                          ),
                        );
                        say(t('saved'));
                      })
                    }
                  >
                    {t('draft')}
                  </button>
                )}
                {can.save && (
                  <button
                    className="strong"
                    disabled={
                      !review?.input ||
                      review.mismatch ||
                      review.stickers > 5000 ||
                      (Number(expected) > 0 &&
                        Number(expected) !== data.lines.length)
                    }
                    onClick={() =>
                      void work(async () => {
                        if (!review?.input) return;
                        const saved = confirmed.parse(
                          await api({
                            action: 'save',
                            counter,
                            version,
                            input: review.input,
                            draft: draft?.id,
                            draftVersion: draft?.version,
                          }),
                        );
                        book(saved);
                        resume(undefined);
                        await refresh();
                        if (can.print && saved.stickers) go('queue');
                        else say(t('result', saved));
                      })
                    }
                  >
                    {t(can.print ? 'save' : 'only')}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        {tab === 'queue' && can.print && (
          <div className="single">
            <h1>{t('queue')}</h1>
            {receipt && <p className="labelStatus">{t('result', receipt)}</p>}
            {!state.jobs.length && <p>{t('empty')}</p>}
            {state.jobs.map((job) => (
              <section className="batch" key={job.id}>
                <div>
                  <h3>
                    {job.snapshot[0]?.p.item} · {job.total} {t('stickers')}
                  </h3>
                  <p>
                    {t(job.state)} · {job.confirmed} / {job.total}
                  </p>
                  {job.state === 'sending' && (
                    <>
                      <b>
                        {job.confirmed + 1}–{job.sent} / {job.total}
                      </b>
                      <p>{t('warn')}</p>
                    </>
                  )}
                  <div className="flexLine">
                    {job.state === 'ready' ? (
                      <button
                        className="strong"
                        onClick={() => void work(() => send(job))}
                      >
                        {t(
                          (device.verified ||
                            (job.confirmed > 0 && device.version === 0)) &&
                            (job.confirmed > 0 ||
                              runBatches(
                                job.total,
                                cfg.cols,
                                device.profile.batch,
                                true,
                                true,
                              ).length === 1)
                            ? 'next'
                            : 'test',
                        )}
                      </button>
                    ) : job.state === 'sending' ? (
                      <button
                        className="strong"
                        onClick={() =>
                          void work(() =>
                            act({
                              action: 'confirm',
                              id: job.id,
                              version: job.version,
                            }),
                          )
                        }
                      >
                        {t('confirm')}
                      </button>
                    ) : (
                      <button
                        onClick={() =>
                          void work(() =>
                            act({ action: 'reprint', id: job.id, counter }),
                          )
                        }
                      >
                        {t('reprint')}
                      </button>
                    )}
                    {['ready', 'sending'].includes(job.state) && (
                      <button
                        onClick={() =>
                          void work(() =>
                            act({
                              action: 'stop',
                              id: job.id,
                              version: job.version,
                            }),
                          )
                        }
                      >
                        {t('stop')}
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <p>{t('preview')}</p>
                  <div className="proof">
                    {job.snapshot.slice(0, 3).map((j, i) => (
                      <LabelView
                        key={i}
                        cfg={cfg}
                        {...j}
                        sourceQr={j.tag ?? j.sourceQr}
                      />
                    ))}
                  </div>
                </div>
              </section>
            ))}
            <button
              onClick={() =>
                void work(async () => {
                  await refresh();
                })
              }
            >
              {t('latest')}
            </button>
            {state.jobs.length === 20 && (
              <button
                onClick={() =>
                  void work(async () => {
                    await refresh(state.jobs.at(-1)?.id);
                  })
                }
              >
                {t('older')}
              </button>
            )}
          </div>
        )}
        {tab === 'quick' && can.print && (
          <form
            className="single"
            onSubmit={form(async (f) => {
              const v = (k: string) => String(f.get(k) ?? '');
              const kind = z
                .enum(['quick', 'bag', 'rack', 'carton', 'legacy'])
                .parse(v('kind'));
              await act({
                action: 'quick',
                counter,
                kind,
                item: v('name'),
                rate: money(v('rate')) ?? 0,
                copies: Number(v('stickers')),
                pack: Number(v('pack')),
                detail: v('detail'),
                source: v('source'),
              });
              go('queue');
            })}
          >
            <h1>{t('quick')}</h1>
            <section className="billGrid">
              <label>
                {t('kind')}
                <select name="kind">
                  {['quick', 'bag', 'carton', 'rack', 'legacy'].map((k) => (
                    <option value={k} key={k}>
                      {t(k)}
                    </option>
                  ))}
                </select>
              </label>
              {['name', 'detail', 'source', 'rate', 'pack', 'stickers'].map(
                (k) => (
                  <label key={k}>
                    {t(k)}
                    <input
                      name={k}
                      defaultValue={['pack', 'stickers'].includes(k) ? '1' : ''}
                    />
                  </label>
                ),
              )}
              <button className="strong">{t('create')}</button>
            </section>
          </form>
        )}
        {tab === 'settings' && enabled.settings && (
          <div className="single">
            <h1>{t('settings')}</h1>
            <form
              className="flexLine"
              onSubmit={form((f) =>
                act({
                  action: 'rack',
                  code: f.get('floor')
                    ? rackCode(
                        String(f.get('floor')),
                        String(f.get('rack')),
                        String(f.get('box')),
                      )
                    : String(f.get('rack')),
                }),
              )}
            >
              <label>
                {t('code')}
                <input name="rack" required />
              </label>
              <label>
                {t('floor')}
                <input name="floor" placeholder="G / 1 / 2" />
              </label>
              <label>
                {t('boxNumber')}
                <input name="box" placeholder="—" />
              </label>
              <button>{t('addRack')}</button>
            </form>
            <section className="setupWizard">
              <h3>{bi('Zero-friction printer setup', 'आसान प्रिंटर सेटअप')}</h3>
              <div className="flexLine">
                <span className="pillReady">
                  ✓{' '}
                  {bi('Browser / PDF Print: Ready', 'ब्राउज़र / PDF प्रिंट: तैयार')}
                </span>
                <span className="pillInfo">
                  {printers.length
                    ? bi(
                        `QZ Tray: ${printers.length} found`,
                        `QZ Tray: ${printers.length} प्रिंटर मिले`,
                      )
                    : bi(
                        'QZ Tray: Not checked yet',
                        'QZ Tray: अभी जाँचा नहीं गया',
                      )}
                </span>
                <span className="pillInfo">
                  {isWebSerialSupported()
                    ? bi('USB Serial: Available', 'USB सीरियल: उपलब्ध')
                    : bi(
                        'USB Serial: Desktop Chrome/Edge',
                        'USB सीरियल: Chrome/Edge',
                      )}
                </span>
              </div>
              {(() => {
                const sampleTestJob = {
                  p: {
                    ...blankProduct(),
                    id: '00000000-0000-7000-8000-000000000001',
                    item: shop || 'Sample Kundan Ring',
                    code: 'TEST-01',
                    rate: 99900,
                    color: 'Gold',
                    style: 'Demo',
                    pack: 1,
                  },
                  qtyOnLabel: 1,
                  copies: 1,
                  labelIndex: 0,
                };
                return (
                  <div className="flexLine">
                    <button
                      type="button"
                      className="strong"
                      onClick={() =>
                        void work(async () => {
                          if (cfg.qzPrinter) {
                            await printQzTSPL(
                              cfg.qzPrinter,
                              await buildLabelBitmapJob(cfg, [sampleTestJob]),
                            );
                            say(
                              bi(
                                `Test sticker sent to ${cfg.qzPrinter}.`,
                                `टेस्ट स्टिकर ${cfg.qzPrinter} पर भेजा गया।`,
                              ),
                            );
                          } else {
                            flushSync(() =>
                              spool({ cfg, jobs: [sampleTestJob] }),
                            );
                            try {
                              await printDocument(document, frame);
                            } finally {
                              spool(undefined);
                            }
                          }
                        })
                      }
                    >
                      {bi('Print 1 test sticker', '1 टेस्ट स्टिकर प्रिंट करें')}
                    </button>
                    {isWebSerialSupported() && (
                      <button
                        type="button"
                        onClick={() =>
                          void work(async () => {
                            await printWebSerialTSPL(
                              await buildLabelBitmapJob(cfg, [sampleTestJob]),
                            );
                            say(
                              bi(
                                'Test sticker sent over direct USB Serial.',
                                'USB सीरियल से टेस्ट स्टिकर भेजा गया।',
                              ),
                            );
                          })
                        }
                      >
                        {bi('Test direct USB Serial', 'USB सीरियल से टेस्ट करें')}
                      </button>
                    )}
                  </div>
                );
              })()}
              <details>
                <summary>
                  {bi(
                    '1-page store visit printer checklist (TSC / TVS / Xprinter)',
                    'दुकान सेटअप चेकलिस्ट (TSC / TVS / Xprinter)',
                  )}
                </summary>
                <ol>
                  <li>
                    {bi(
                      'No QZ Tray yet? Choose "Browser / Save as PDF" below and click "Print 1 test sticker" to test immediately with standard Windows driver or PDF.',
                      'QZ Tray नहीं है? "Browser / Save as PDF" चुनें और तुरंत टेस्ट करें।',
                    )}
                  </li>
                  <li>
                    {bi(
                      'For 1-click silent thermal stickers: open QZ Tray on the billing PC, click "Find QZ printers", select your printer, and click "Allow" + remember this site in QZ Tray.',
                      'एक-क्लिक साइलेंट प्रिंटिंग के लिए QZ Tray खोलें, "Find QZ printers" दबाएँ और "Allow" चुनें।',
                    )}
                  </li>
                  <li>
                    {bi(
                      'Using Chrome/Edge with a COM/USB thermal printer? Use "Test direct USB Serial" without installing QZ Tray.',
                      'Chrome/Edge में बिना QZ Tray के "Test direct USB Serial" आज़माएँ।',
                    )}
                  </li>
                  <li>
                    {bi(
                      'Pick sticker roll preset (3×33×15 mm, 50×20 mm, 2×38 mm, or 50×25 mm), adjust X/Y mm offsets by ±1 mm after checking 1 test sticker, and save.',
                      'सही स्टिकर रोल आकार चुनें, 1 टेस्ट स्टिकर देखकर X/Y mm सेट करें और सेव करें।',
                    )}
                  </li>
                </ol>
              </details>
            </section>
            <form
              key={device.version}
              onSubmit={form(async (f) => {
                const p = profile.parse({
                  ...Object.fromEntries(f),
                  showShop: f.has('showShop'),
                  ...Object.fromEntries(
                    ['density', 'speed', 'batch', 'offX', 'offY'].map((k) => [
                      k,
                      Number(f.get(k)),
                    ]),
                  ),
                });
                await act({
                  action: 'printer',
                  counter,
                  version: device.version,
                  profile: p,
                });
              })}
            >
              <h3>{t('printer')}</h3>
              <div className="billGrid">
                <label>
                  {t('profile')}
                  <select name="preset" defaultValue={d.preset}>
                    {['rjrow', 'rj', '2up38', '50x25'].map((k, i) => (
                      <option key={k} value={k}>
                        {
                          [
                            '3 × 33 × 15 mm',
                            '50 × 20 mm',
                            '2 × 38 mm',
                            '50 × 25 mm',
                          ][i]
                        }
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t('printer')}
                  <select name="printer" defaultValue={d.printer}>
                    <option value="">{t('browser')}</option>
                    {[...new Set([d.printer, ...printers])]
                      .filter(Boolean)
                      .map((p) => (
                        <option key={p}>{p}</option>
                      ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() =>
                    void work(async () => found(await listQzPrinters()))
                  }
                >
                  {t('find')}
                </button>
                {(['batch', 'offX', 'offY', 'density', 'speed'] as const).map(
                  (k) => (
                    <label key={k}>
                      {k.startsWith('off') ? k.slice(-1) + ' mm' : t(k)}
                      <input
                        type="number"
                        step="any"
                        name={k}
                        required
                        defaultValue={d[k]}
                      />
                    </label>
                  ),
                )}
                <label className="check">
                  <input
                    type="checkbox"
                    defaultChecked={d.showShop}
                    name="showShop"
                  />
                  {t('show')}
                </label>
                <button>{t('savePrinter')}</button>
              </div>
            </form>
            {config && (
              <form
                key={'shop' + version}
                onSubmit={form(async (f) => {
                  const grants = Object.fromEntries(
                    roles.map((r) => [r, f.getAll(r)]),
                  );
                  const config = settings.parse({
                    margin: f.get('margin') ? Number(f.get('margin')) : null,
                    paidLimit: Number(f.get('limit')),
                    consent: f.has('consent'),
                    grants,
                  });
                  await act({
                    action: 'settings',
                    version,
                    config,
                    key: String(f.get('key') || '').toUpperCase() || undefined,
                  });
                })}
              >
                <h3>{t('shop')}</h3>
                <div className="billGrid">
                  <label>
                    {t('margin')}
                    <input
                      name="margin"
                      type="number"
                      min={0}
                      max={1000}
                      defaultValue={config.margin ?? ''}
                    />
                  </label>
                  <label>
                    {t('limit')}
                    <input
                      name="limit"
                      type="number"
                      min={0}
                      max={100000}
                      defaultValue={config.paidLimit}
                    />
                  </label>
                  <label>
                    {t('key')}
                    <input
                      type="password"
                      autoComplete="new-password"
                      name="key"
                      maxLength={10}
                    />
                  </label>
                </div>
                <p>{t('consent')}</p>
                <p>
                  {state.providers?.length
                    ? t('providers') + ' · ' + state.providers.join(', ')
                    : t('noProviders')}
                </p>
                <label className="check">
                  <input
                    type="checkbox"
                    name="consent"
                    defaultChecked={config.consent}
                  />
                  {t('allow')}
                </label>
                <details>
                  <summary>{t('rights')}</summary>
                  {roles.map((r) => (
                    <section key={r}>
                      <h3>{t(r)}</h3>
                      <div className="flexLine">
                        {actions.map((a, i) => (
                          <label className="check" key={a}>
                            <input
                              name={r}
                              value={a}
                              type="checkbox"
                              defaultChecked={config.grants[r]?.includes(a)}
                            />
                            {t(
                              ['read', 'only', 'print', 'design', 'costView'][
                                i
                              ] ?? '',
                            )}
                          </label>
                        ))}
                      </div>
                    </section>
                  ))}
                </details>
                <div className="flexLine">
                  <button className="strong">{t('saveSettings')}</button>
                  <button
                    type="button"
                    onClick={() =>
                      void work(async () => {
                        const result = z
                          .record(z.string(), z.boolean())
                          .parse(await api({ action: 'probe' }));
                        say(
                          Object.entries(result)
                            .map(([k, v]) => k + (v ? ' ✓' : ' ×'))
                            .join(' · '),
                        );
                      })
                    }
                  >
                    {t('provider')}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </fieldset>
      {print && (
        <div id="printroot" style={{ display: 'none' }}>
          <PrintSheet {...print} />
        </div>
      )}
    </main>
  );
}
