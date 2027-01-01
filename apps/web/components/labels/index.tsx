'use client';
import './workspace.css';

import {
  actions,
  buildDirectPrintJob,
  draftPayload,
  expandJobs,
  type Job,
  type LabelCommand,
  layout,
  normalize,
  numericDigits,
  printDocument,
  printQzRaw,
  PrintSheet,
  printWebSerialRaw,
  profile,
  roles,
  runBatches,
  savedRackCode,
  settings,
  validateLabelBitmapJob,
  validateLabelPrint,
} from '@mba/labels';
import { useLocale, useTranslations } from 'next-intl';
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { z } from 'zod';

import { isSfxEnabled, playSfx, setSfxEnabled } from '../../lib/sfx';
import { accountRequest, AccountRequestError } from '../account/client';
import { ExpertHelp } from '../expert-help';
import { ManualLink } from '../manual-link';
import { ThemeToggle } from '../theme-toggle';
import { BatchProof, QueueAlignment, Reprint } from './batch-tools';
import { BillCrop } from './bill-crop';
import { isPdf, joinPages, pageFile, pdfPages } from './bill-pages';
import { BillsToCount } from './counting';
import { type LabelDestination, labelHref } from './destination';
import { LabelStudio } from './label-studio';
import { LabelTwin } from './label-twin';
import {
  type Batch,
  checkRow,
  compress,
  confirmed,
  type Draft,
  empty,
  fields,
  fresh,
  fromRead,
  id,
  money,
  nameMatches,
  repeatedSerials,
  type Row,
  rupees,
  sampleDemoBill,
  type State,
  summary,
  supplierItems,
} from './model';
import { PurchaseProof } from './purchase-proof';
import { PurchaseSheet } from './purchase-sheet';
import { goods } from './worksheet';

const tabs = ['purchase', 'queue', 'quick', 'settings'] as const;
type Tab = (typeof tabs)[number];
const frame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
export function Workspace({
  org,
  start,
  practice = false,
}: {
  practice?: boolean;
  org: string;
  start: LabelDestination;
}) {
  const t = useTranslations('labels'),
    locale = useLocale();
  const bi = (en: string, hi: string) => (locale === 'hi' ? hi : en);
  const [tab, go] = useState<Tab>(start.tab),
    [state, set] = useState<State>(),
    [busy, wait] = useState(false),
    [notice, say] = useState(''),
    [shopFeedback, setShopFeedback] = useState(false),
    [counter, choose] = useState(start.counter);
  const [demo, setDemo] = useState(practice);
  const [data, edit] = useState(() =>
      practice ? sampleDemoBill('DEMO') : fresh(),
    ),
    [photo, show] = useState(''),
    // Pages 2… of a multi-page or PDF bill; page 1 is `photo`.
    [pages, setPages] = useState<string[]>([]),
    [kept, retain] = useState(false),
    [expected, count] = useState(practice ? '4' : ''),
    [bulk, paste] = useState(''),
    [draft, resume] = useState<{ id: string; version: number }>(),
    [handoffs, sent] = useState(0);
  const [printers, found] = useState<string[]>([]),
    [print, spool] = useState<{
      cfg: ReturnType<typeof layout>;
      jobs: Job[];
    }>(),
    [receipt, book] = useState<{ pieces: number; stickers: number }>(),
    [quickKind, pickKind] = useState('quick'),
    [savedRack, selectRack] = useState(''),
    [consentAsked, askConsent] = useState(false);
  const [proof, showProof] = useState(false);
  const [pendingPrices, flagPrices] = useState(false);
  const [source, stage] = useState<{ file: File; original: string }>();
  const [sheet, showSheet] = useState(false),
    [wide, expand] = useState(false),
    [revision, renew] = useState(0);
  const [selected, selectRow] = useState(0),
    [sound, sounds] = useState(false),
    [reading, readStatus] = useState(false),
    [error, showError] = useState(false),
    [pageNumber, viewPage] = useState(0),
    [zoom, resize] = useState(1);
  const viewer = useRef<HTMLDialogElement>(null);
  const shopStatus = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (shopFeedback && notice && !busy)
      shopStatus.current?.scrollIntoView({ block: 'nearest' });
  }, [shopFeedback, notice, busy]);
  useEffect(() => sounds(isSfxEnabled()), []);
  const checks = useMemo(
    () => data.lines.map((l) => checkRow(l, state?.margin ?? null)),
    [data.lines, state?.margin],
  );
  const issues = checks.flatMap((c, i) => (c.bad.size ? [i] : []));
  const active = Math.min(selected, data.lines.length - 1);
  const hasData = data.lines.some((l) => Object.values(l).some(Boolean));
  const goTo = (i: number, key: keyof Row = 'name') => {
    if (sheet && !wide && ['sr', 'colour', 'unit'].includes(key))
      showSheet(false);
    selectRow(i);
    requestAnimationFrame(() => {
      const cell = document.getElementById('purchase-' + i + '-' + key);
      cell?.focus({ preventScroll: true });
      cell?.scrollIntoView({ block: 'center', behavior: 'instant' });
      if (cell instanceof HTMLInputElement) cell.select();
    });
  };
  const api = useCallback(
    (input: LabelCommand) =>
      accountRequest('/api/me/labels/' + org, 'POST', input),
    [org],
  );
  // Recent matches are immediate. Look up older articles only for the open
  // row, and ignore late responses if the supplier, colour or shop changes.
  // Tags per piece (Rungnna): some goods carry one tag inside the pack and one
  // outside. Each sticker prints that many times in a row; the server still
  // counts stickers, so stock and resume counts do not change.
  const [tags, setTags] = useState<1 | 2 | 3>(() => {
    try {
      const n = Number(localStorage.getItem('mba.tagsEach.' + org));
      return n === 2 || n === 3 ? n : 1;
    } catch {
      return 1;
    }
  });
  // The tag multiplier can change after stopping. Remember the original
  // size for this session. After reload ask for sets without guessing the size.
  const [sentTags, recordTags] = useState<Record<string, number>>({});
  const chooseTags = (n: 1 | 2 | 3) => {
    setTags(n);
    try {
      localStorage.setItem('mba.tagsEach.' + org, String(n));
    } catch {
      // Private browsing: the choice lasts for this visit.
    }
  };
  // The owner's channels for listing a bill's items, remembered on this device.
  const [listOn, setListOn] = useState<{ retail: boolean; trade: boolean }>(
    () => {
      try {
        return {
          retail: false,
          trade: false,
          ...JSON.parse(localStorage.getItem('mba.listOnline.' + org) ?? '{}'),
        };
      } catch {
        return { retail: false, trade: false };
      }
    },
  );
  const chooseListing = (v: { retail: boolean; trade: boolean }) => {
    setListOn(v);
    try {
      localStorage.setItem('mba.listOnline.' + org, JSON.stringify(v));
    } catch {
      // Private browsing: the choice lasts for this visit.
    }
  };
  const [catalogue, setCatalogue] = useState<{
    key: string;
    stock: State['stock'];
  }>();
  const supplierName = normalize(data.supplier),
    articleKey = normalize(data.lines[active]?.article ?? ''),
    colourKey = normalize(data.lines[active]?.colour ?? ''),
    lookupKey = JSON.stringify([org, supplierName, articleKey, colourKey]),
    canSearch =
      !demo &&
      !sheet &&
      tab === 'purchase' &&
      !!(state?.can.read || state?.can.save);
  useEffect(() => {
    if (!canSearch || !supplierName || !articleKey) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void api({
        action: 'supplierArticle',
        supplier: supplierName,
        article: articleKey,
        colour: colourKey,
      })
        .then((res) => {
          const stock = (res as { stock?: State['stock'] }).stock;
          if (current && Array.isArray(stock))
            setCatalogue({ key: lookupKey, stock });
        })
        .catch(() => {
          /* Recent stock remains usable offline. */
        });
    }, 350);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [api, canSearch, supplierName, articleKey, colourKey, lookupKey, state]);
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
        go((current) => {
          const buy = s.can.save || s.can.read,
            manage = s.can.design || s.can.owner;
          if (
            current === 'purchase'
              ? buy
              : current === 'settings'
                ? manage
                : s.can.print
          )
            return current;
          return buy ? 'purchase' : s.can.print ? 'queue' : 'settings';
        });
      })
      .catch(() => say(t('locked')));
  }, [refresh, t]);
  // Open a saved worksheet: a resumed draft, or a bill taken back from the
  // counter (no draft id, so saving it starts a fresh draft).
  function restore(
    payload: Draft & { expected?: number },
    d?: { id: string; version: number },
  ) {
    resume(d);
    const { expected: rows, ...saved } = payload;
    edit(saved);
    showSheet(saved.lines.length > 1);
    expand(false);
    renew((r) => r + 1);
    selectRow(0);
    stage(undefined);
    setPages([]);
    show('');
    retain(false);
    count(rows ? String(rows) : '');
    book(undefined);
    if (payload.photo)
      void work(async () => {
        const ref = z
          .object({ url: z.url(), keep: z.boolean() })
          .parse(await api({ action: 'photo', id: payload.photo ?? '' }));
        retain(ref.keep);
        show(ref.url);
      });
  }
  async function work(fn: () => Promise<void>, inShopForm = false) {
    if (busy) return;
    setShopFeedback(inShopForm);
    wait(true);
    showError(false);
    say('');
    try {
      await fn();
    } catch (error) {
      playSfx('warn');
      showError(true);
      const code =
        error instanceof AccountRequestError
          ? error.code
          : error instanceof Error && /^[A-Z_]+$/.test(error.message)
            ? error.message
            : '';
      const specific: Record<string, string> = {
        INVALID_RACK: 'badRack',
        INVALID_RACK_INPUT: 'badRackInput',
        AI_READER_BUSY: 'readerBusy',
        AI_READER_UNREADABLE: 'readerUnreadable',
        AI_READER_OFFLINE: 'readerOffline',
        INVALID_PRICE: 'badPrice',
        INVALID_LABEL: 'badLabel',
        INVALID_PHOTO: 'badPhoto',
        AI_TIMEOUT: 'aiTimeout',
        AI_ALLOWANCE_EXHAUSTED: 'aiAllowance',
        AI_DAILY_LIMIT: 'aiDay',
        AI_CONSENT_REQUIRED: 'aiConsent',
      };
      const problem: Record<string, string> = {
        DIFFERENT_BILLS: bi(
          'The supplier, bill number or date differs between pages. Select pages of one bill or enter the rows manually.',
          'अलग पेज पर सप्लायर, बिल नंबर या तारीख मेल नहीं खाती। एक ही बिल के पेज चुनें या हाथ से भरें।',
        ),
        TOO_MANY_PAGES: bi(
          'Choose up to 8 pages. For longer bills, paste the rows from Excel. No pages were added.',
          'अधिकतम 8 पेज चुनें। लंबे बिल के लिए Excel से पंक्तियाँ पेस्ट करें। कोई पेज नहीं जुड़ा।',
        ),
        TOO_MANY_ROWS: bi(
          'More than 250 rows. Check the page selection before entering the bill.',
          '250 से अधिक पंक्तियाँ। बिल दर्ज करने से पहले पेज जाँचें।',
        ),
        PDF_TOO_LARGE: bi('Choose a PDF under 20 MB.', '20 MB से छोटी PDF चुनें।'),
        PDF_UNREADABLE: bi(
          'Cannot open this PDF. Try clear photos or paste rows from Excel.',
          'PDF नहीं खुली। साफ़ फ़ोटो चुनें या Excel से पंक्तियाँ पेस्ट करें।',
        ),
      };
      if (problem[code]) {
        say(problem[code]);
        return;
      }
      if (
        code === 'AI_CONSENT_REQUIRED' &&
        state?.can.owner &&
        tab === 'purchase' &&
        !state.config?.consent
      ) {
        askConsent(true);
        return;
      }
      if (code === 'OWNER_SETTLES') {
        say(
          bi(
            'This rack has a shortfall. Ask the owner to save this purchase or receive it on a different rack.',
            'इस रैक में कमी है। मालिक से खरीद सेव करवाएँ या दूसरे रैक पर माल लें।',
          ),
        );
        return;
      }
      if (specific[code]) {
        say(t(specific[code]));
        return;
      }
      if (code === 'AI_BEDROCK') {
        say(t('noAI'));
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
      readStatus(false);
    }
  }
  const bar = (
    <header>
      <a href="/plans">
        <svg
          aria-hidden="true"
          width="25"
          height="25"
          viewBox="0 0 25 25"
          fill="currentColor"
        >
          <path d="M1 13l6-1v11l-6 1zm8-6 6-1v16l-6 1zm8-5 6-1v20l-6 1z" />
        </svg>
        Newvora
      </a>
      <span>{state?.shop}</span>
      <button
        className="audio-toggle"
        aria-label={bi('Sound effects', 'ध्वनि संकेत')}
        aria-pressed={sound}
        onClick={() => {
          sounds(!sound);
          setSfxEnabled(!sound);
          if (!sound) playSfx('tap');
        }}
      >
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          aria-hidden="true"
          stroke="currentColor"
          strokeWidth="1.8"
          fill="none"
        >
          <path d="M3 9h4l5-5v16l-5-5H3Z" />
          <path
            d={
              sound
                ? 'M16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14'
                : 'M16 10l5 5m0-5-5 5'
            }
          />
        </svg>
      </button>
      <a
        href={labelHref(locale === 'hi' ? 'en' : 'hi', org, {
          tab,
          counter,
          job: counter === start.counter ? start.job : undefined,
        })}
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
  const duplicates = repeatedSerials(data.lines);
  const cfg = layout(shop, device.profile),
    review = summary(data, state.margin);
  function form(fn: (f: FormData) => Promise<void>) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void work(() => fn(f), e.currentTarget.id === 'shop-rules');
    };
  }
  /** Sends each saved row's photo to the variant it landed on; one photo per variant. */
  async function attachPhotos(
    placed: ({ variant: string; version: number } | null)[] | undefined,
  ) {
    const count = { tried: 0, done: 0, failed: 0 };
    const seen = new Set<string>();
    for (const [i, l] of data.lines.entries()) {
      const p = placed?.[i];
      if (!l.photo || !p || seen.has(p.variant)) continue;
      seen.add(p.variant);
      count.tried++;
      try {
        await accountRequest('/api/me/catalogue/' + org, 'POST', {
          action: 'photo',
          variant: p.variant,
          version: p.version,
          data: l.photo.slice(l.photo.indexOf(',') + 1),
        });
        count.done++;
      } catch {
        count.failed++;
      }
    }
    return count;
  }
  /** Lists the saved bill's items on the chosen channels, never unlisting anything. */
  async function listOnline(
    placed: ({ product?: string } | null)[] | undefined,
  ) {
    const o = state?.online;
    const retail = !!o?.retail && !o.auto && listOn.retail;
    const trade = !!o?.trade && listOn.trade;
    if (!o?.ready || (!retail && !trade)) return '';
    const rows = data.lines
      .map((l, i) => ({ l, product: placed?.[i]?.product }))
      .filter((x): x is { l: Row; product: string } => !!x.product);
    const products = [...new Set(rows.map((x) => x.product))];
    if (!products.length) return '';
    const stats = z.object({
      ready: z.number(),
      missingPrice: z.number(),
      hiddenOrEmpty: z.number(),
      missingPhoto: z.number(),
    });
    const response = z.object({
      listing: z
        .object({
          preview: z.boolean(),
          retail: stats.optional(),
          trade: stats.optional(),
        })
        .optional(),
    });
    try {
      // A purchase contains at most 250 rows, the publish limit.
      const result = response.parse(
        await accountRequest('/api/me/website/' + org, 'POST', {
          action: 'publish',
          products,
          retail,
          trade,
          keep: true,
        }),
      );
      const status = result.listing;
      if (!status)
        return bi(
          'Listing request saved. Check Website → Products for availability.',
          'लिस्टिंग अनुरोध सहेजा। उपलब्धता के लिए वेबसाइट → प्रोडक्ट देखें।',
        );
      const describe = (
        label: string,
        counts: z.infer<typeof stats>,
        wholesale = false,
      ) =>
        [
          `${label} · ${counts.ready}/${products.length} ${bi('ready', 'तैयार')}`,
          counts.missingPrice
            ? counts.missingPrice +
              ' ' +
              (wholesale
                ? bi(
                    counts.missingPrice === 1
                      ? 'needs a trade price'
                      : 'need trade prices',
                    'को थोक भाव चाहिए',
                  )
                : bi(
                    counts.missingPrice === 1
                      ? 'needs a selling price'
                      : 'need selling prices',
                    'को बिक्री भाव चाहिए',
                  ))
            : '',
          counts.hiddenOrEmpty
            ? counts.hiddenOrEmpty +
              ' ' +
              bi('hidden or out of stock', 'छिपे हैं या स्टॉक नहीं है')
            : '',
          wholesale && counts.missingPhoto
            ? counts.missingPhoto +
              ' ' +
              bi(
                counts.missingPhoto === 1
                  ? 'needs a photo for the trade sheet'
                  : 'need photos for the trade sheet',
                'को थोक सूची के लिए फ़ोटो चाहिए',
              )
            : '',
        ]
          .filter(Boolean)
          .join(' · ');
      return [
        status.preview ? bi('Website preview', 'वेबसाइट पूर्वावलोकन') : '',
        status.retail
          ? describe(bi('Shop website', 'शॉप वेबसाइट'), status.retail)
          : '',
        status.trade
          ? describe(bi('Trade portal', 'ट्रेड पोर्टल'), status.trade, true)
          : '',
      ]
        .filter(Boolean)
        .join(' / ');
    } catch {
      return bi(
        'Bill saved, but the items could not be listed online. List them from Website → Products.',
        'बिल सेव, पर आइटम ऑनलाइन नहीं जुड़े। वेबसाइट → प्रोडक्ट से जोड़ें।',
      );
    }
  }
  const act = async (input: LabelCommand) => {
    await api(input);
    await refresh();
    say(t('saved'));
    if (input.action === 'confirm' || input.action === 'printer')
      playSfx('success');
  };
  async function send(job: Batch) {
    // A real packet code can be wider than the calibration sample. Explain
    // how to fix it here. The server rechecks the current profile at claim.
    try {
      validateLabelPrint(cfg, job.snapshot);
      if (cfg.output === 'qz' || cfg.transport === 'serial')
        validateLabelBitmapJob(cfg, job.snapshot);
    } catch (err) {
      showError(true);
      playSfx('warn');
      say(err instanceof Error ? err.message : t('warn'));
      return;
    }
    const answer = z
      .object({ from: z.number(), to: z.number(), profile })
      .parse(
        await api({
          action: 'claim',
          id: job.id,
          version: job.version,
          printerVersion: device.version,
        }),
      );
    recordTags((prev) => ({ ...prev, [job.id]: tags }));
    const jobs = expandJobs(job.snapshot)
      .slice(answer.from, answer.to)
      .flatMap((j, i) =>
        Array.from({ length: tags }, () => ({
          ...j,
          copies: 1,
          labelIndex: answer.from + i,
        })),
      );
    const printCfg = layout(shop, answer.profile);
    const transport = printCfg.transport ?? printCfg.output ?? 'browser';
    try {
      if (transport === 'serial') {
        await printWebSerialRaw(
          await buildDirectPrintJob(printCfg, jobs),
          printCfg.baudRate ?? 9600,
        );
      } else if (transport === 'qz' && printCfg.qzPrinter) {
        await printQzRaw(
          printCfg.qzPrinter,
          await buildDirectPrintJob(printCfg, jobs),
        );
      } else {
        flushSync(() => spool({ cfg: printCfg, jobs }));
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
    stage(undefined);
    setPages([]);
    showProof(false);
    showSheet(false);
    expand(false);
    setDemo(false);
    if (practice) {
      const url = new URL(window.location.href);
      url.searchParams.delete('practice');
      window.history.replaceState(window.history.state, '', url);
    }
    selectRow(0);
    showError(false);
    edit(fresh());
    show('');
    count('');
    resume(undefined);
    book(undefined);
    paste('');
    say('');
  };
  function jumpTo(id: string) {
    requestAnimationFrame(() => {
      const field = document.getElementById(id);
      if (
        id === 'label-align' &&
        field?.parentElement instanceof HTMLDetailsElement
      )
        field.parentElement.open = true;
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({
        block: id.startsWith('bill-') ? 'start' : 'center',
        behavior: 'instant',
      });
    });
  }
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
                disabled={busy}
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
              disabled={busy}
              maxLength={80}
              defaultValue={counter}
            />
          </label>
          <button disabled={busy} aria-label={t('change')}>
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
      {!(tab === 'settings' && shopFeedback) && (busy || notice) && (
        <p className="labelStatus" data-error={error} role="status">
          {reading
            ? bi(
                'Reading handwriting and checking rows…',
                'लिखावट और पंक्तियाँ जाँची जा रही हैं…',
              )
            : busy
              ? t('working')
              : notice}
        </p>
      )}
      <fieldset disabled={busy}>
        {tab === 'purchase' && enabled.purchase && (
          <div className="billSplit" data-expanded={wide && sheet}>
            <aside>
              <div className="desk-title">
                <h1 tabIndex={-1} id="bill-photo">
                  {t('photo')}
                </h1>
                <button
                  className="bill-jump"
                  type="button"
                  onClick={() => jumpTo('bill-review')}
                >
                  {t('lines')} ↓
                </button>
              </div>
              {demo ? (
                <div className="practice-bill">
                  <h3>{bi('Practice bill', 'अभ्यास बिल')}</h3>
                  <p>
                    {bi(
                      'Try changing a quantity. Match the total to the four lines below. Nothing is saved or printed.',
                      'मात्रा बदलकर देखें। नीचे की चार लाइनों का जोड़ मिलाएँ। न सेव होगा न प्रिंट।',
                    )}
                  </p>
                  <ol>
                    {sampleDemoBill().lines.map((l) => (
                      <li key={l.article}>
                        <span>{l.article}</span>
                        <span>
                          {l.quantity} × ₹{l.cost}
                        </span>
                        <b>₹{l.amount}</b>
                      </li>
                    ))}
                  </ol>
                  <strong>{bi('Bill total', 'बिल कुल')} · ₹3,400</strong>
                  <button type="button" onClick={reset}>
                    {bi('Exit practice', 'अभ्यास बंद करें')}
                  </button>
                </div>
              ) : (
                <p>{t('guide')}</p>
              )}
              {can.read && !demo && (
                <>
                  <div className="flexLine read-action">
                    <label>
                      {t('rows')}
                      <input
                        inputMode="numeric"
                        value={expected}
                        placeholder="—"
                        onChange={(e) => {
                          const n = numericDigits(e.target.value);
                          if (/^\d{0,3}$/.test(n) && Number(n) <= 250) count(n);
                        }}
                      />
                    </label>
                    <button
                      className="strong"
                      disabled={!photo && !data.photo}
                      onClick={() =>
                        void work(async () => {
                          if (
                            hasData &&
                            !window.confirm(
                              bi(
                                'Replace the current items with a fresh reading?',
                                'मौजूदा सामान को दोबारा पढ़े गए विवरण से बदलें?',
                              ),
                            )
                          )
                            return;
                          // No upload or bill-reading attempt when this shop cannot use the reader.
                          if (state.reader === 'off')
                            throw new Error('AI_READER_OFFLINE');
                          if (state.reader === 'consent')
                            throw new Error('AI_CONSENT_REQUIRED');
                          readStatus(true);
                          const raw = photo.split(',')[1] ?? '';
                          // Without photo storage the photo is read as it
                          // is and not kept, as in rungnna.
                          let ref = data.photo;
                          if (!ref)
                            ref = await api({ action: 'upload', data: raw })
                              .then((r) => id.parse(r).id)
                              .catch((e: unknown) => {
                                if (
                                  e instanceof AccountRequestError &&
                                  e.code === 'STORAGE_UNAVAILABLE' &&
                                  raw
                                )
                                  return undefined;
                                throw e;
                              });
                          if (ref) edit((prev) => ({ ...prev, photo: ref }));
                          const response = await api(
                            ref
                              ? {
                                  action: 'read',
                                  id: ref,
                                  expected: pages.length ? 0 : Number(expected),
                                }
                              : {
                                  action: 'read',
                                  data: raw,
                                  expected: pages.length ? 0 : Number(expected),
                                },
                          );
                          let bill = fromRead(response, ref, data.rack);
                          // Further pages of the same bill are read as they
                          // are (not kept) and joined in page order.
                          let pageLines = z
                            .object({ lineCount: z.number().nullish() })
                            .parse(response).lineCount;
                          if (pages.length) {
                            const read = [bill];
                            for (const [i, page] of pages.entries()) {
                              say(
                                bi(
                                  `Reading page ${i + 2} of ${pages.length + 1}…`,
                                  `पेज ${i + 2} / ${pages.length + 1} पढ़ रहे हैं…`,
                                ),
                              );
                              const more = await api({
                                action: 'read',
                                data: page.split(',')[1] ?? '',
                                expected: 0,
                              });
                              read.push(fromRead(more, undefined, data.rack));
                              const n = z
                                .object({ lineCount: z.number().nullish() })
                                .parse(more).lineCount;
                              pageLines =
                                pageLines && n ? pageLines + n : undefined;
                            }
                            bill = joinPages(read) ?? bill;
                            // Reader counts are per page. Subtract the same overlap
                            // from the expected count so a valid bill can be saved.
                            const removed =
                              read.reduce((sum, d) => sum + d.lines.length, 0) -
                              bill.lines.length;
                            if (pageLines)
                              pageLines = Math.max(0, pageLines - removed);
                          }
                          // Keep headers typed before the first reading if the
                          // photo omits them. A fresh reading of a different
                          // document must never inherit a previous bill number.
                          if (!hasData) {
                            for (const field of [
                              'supplier',
                              'date',
                              'bill',
                              'tax',
                              'freight',
                              'total',
                            ] as const)
                              if (!bill[field]) bill[field] = data[field];
                          }
                          edit(bill);
                          showSheet(
                            bill.lines.length > 1 ||
                              bill.lines.some((l) => !l.name && l.article),
                          );
                          expand(false);
                          renew((r) => r + 1);
                          const first = bill.lines.findIndex(
                            (l) => checkRow(l, state.margin).bad.size > 0,
                          );
                          selectRow(Math.max(0, first));
                          const lineCount = pageLines;
                          if (
                            lineCount &&
                            lineCount <= 250 &&
                            lineCount > Number(expected)
                          )
                            count(String(lineCount));
                          const target = Math.max(
                            Number(expected),
                            lineCount ?? 0,
                          );
                          const mismatch =
                            target && target !== bill.lines.length;
                          const needsCheck =
                            first >= 0 ||
                            mismatch ||
                            summary(bill, state.margin)?.mismatch;
                          playSfx(needsCheck ? 'warn' : 'scan');
                          const rows = bill.lines.length;
                          say(
                            bi(
                              rows +
                                (rows === 1 ? ' row' : ' rows') +
                                (needsCheck
                                  ? ' · Review highlighted entries'
                                  : ' · Check against the photo'),
                              rows +
                                ' पंक्तियाँ · ' +
                                (needsCheck
                                  ? 'चिह्नित जानकारी जाँचें'
                                  : 'फ़ोटो से मिलाएँ'),
                            ),
                          );
                          if (window.innerWidth <= 760)
                            requestAnimationFrame(() =>
                              document
                                .querySelector('.billContent')
                                ?.scrollIntoView({ behavior: 'instant' }),
                            );
                        })
                      }
                    >
                      {t('read')}
                    </button>
                  </div>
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
                      multiple
                      accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
                      onChange={(e) => {
                        const files = [...(e.target.files ?? [])];
                        e.target.value = '';
                        if (files.length)
                          void work(async () => {
                            // Photos in the order picked; a PDF gives one
                            // picture per page (at most 8 pages a bill).
                            const all: string[] = [];
                            if (files.length > 8)
                              throw new Error('TOO_MANY_PAGES');
                            for (const f of files) {
                              if (all.length >= 8)
                                throw new Error('TOO_MANY_PAGES');
                              if (isPdf(f)) {
                                const pdf = await pdfPages(
                                  f,
                                  8 - all.length,
                                ).catch((err: unknown) => {
                                  if (
                                    err instanceof Error &&
                                    [
                                      'TOO_MANY_PAGES',
                                      'PDF_TOO_LARGE',
                                    ].includes(err.message)
                                  )
                                    throw err;
                                  throw new Error('PDF_UNREADABLE');
                                });
                                all.push(...pdf.pages);
                              } else all.push(await compress(f));
                            }
                            const [src, ...rest] = all;
                            if (!src) return;

                            const first = files[0];
                            stage({
                              file:
                                first && !isPdf(first)
                                  ? first
                                  : await pageFile(src, 'page-1.jpg'),
                              original: src,
                            });
                            show(src);
                            setPages(rest);
                            playSfx('tap');
                            retain(false);
                            edit((prev) => ({ ...prev, photo: undefined }));
                            book(undefined);
                            if (rest.length)
                              say(
                                bi(
                                  `${rest.length + 1} pages ready. Check the order. Only page 1 can be kept.`,
                                  `${rest.length + 1} पेज तैयार। क्रम जाँचें। केवल पहला पेज सहेजा जा सकता है।`,
                                ),
                              );
                          });
                      }}
                    />
                  </label>
                  <small className="upload-hint">
                    {bi(
                      'Long bill? Pick all its photos together, or its PDF (up to 8 pages).',
                      'लंबा बिल? उसकी सारी फ़ोटो एक साथ चुनें, या उसकी PDF (8 पेज तक)।',
                    )}
                  </small>
                  {pages.length > 0 && (
                    <>
                      <small className="upload-hint">
                        {bi(
                          `Review ${pages.length + 1} pages · One reading per page. Only page 1 can be kept.`,
                          `${pages.length + 1} पेज जाँचें · हर पेज अलग पढ़ा जाएगा। केवल पहला पेज सहेजा जा सकता है।`,
                        )}
                      </small>
                      <ol
                        className="bill-pages"
                        aria-label={bi('Bill pages', 'बिल के पेज')}
                      >
                        <li>
                          <button
                            type="button"
                            className="page-open"
                            aria-label={bi('View page 1', 'पेज देखें 1')}
                            onClick={() => {
                              viewPage(0);
                              resize(1);
                              viewer.current?.showModal();
                            }}
                          >
                            <img src={photo} alt="" />
                            <span>1</span>
                          </button>
                        </li>
                        {pages.map((p, i) => (
                          <li key={i}>
                            <button
                              type="button"
                              className="page-open"
                              aria-label={bi('View page ', 'पेज देखें ') + (i + 2)}
                              onClick={() => {
                                viewPage(i + 1);
                                resize(1);
                                viewer.current?.showModal();
                              }}
                            >
                              <img src={p} alt="" />
                              <span>{i + 2}</span>
                            </button>
                            <button
                              type="button"
                              aria-label={
                                bi('Remove page ', 'पेज हटाएँ ') + (i + 2)
                              }
                              onClick={() =>
                                setPages(pages.filter((_, j) => j !== i))
                              }
                            >
                              ×
                            </button>
                          </li>
                        ))}
                      </ol>
                    </>
                  )}

                  {photo && (
                    <>
                      <div className="photo-tools">
                        <button
                          className="zoom-photo"
                          type="button"
                          onClick={() => {
                            viewPage(0);
                            resize(1);
                            viewer.current?.showModal();
                          }}
                        >
                          {bi('Enlarge photo', 'फ़ोटो बड़ी करें')}
                        </button>
                        {source && (
                          <BillCrop
                            {...source}
                            apply={(src) => {
                              show(src);
                              retain(false);
                              edit((prev) => ({ ...prev, photo: undefined }));
                              say(
                                bi(
                                  'Photo ready. Check the frame before reading.',
                                  'फ़ोटो तैयार है। पढ़ने से पहले जाँचें।',
                                ),
                              );
                            }}
                          />
                        )}
                      </div>
                      <dialog
                        ref={viewer}
                        className="photo-viewer"
                        aria-label={t('photo')}
                      >
                        <div className="flexLine">
                          <button
                            disabled={zoom <= 1}
                            onClick={() => resize(zoom - 0.5)}
                          >
                            −
                          </button>
                          <b>{zoom * 100}%</b>
                          <button
                            disabled={zoom >= 4}
                            onClick={() => resize(zoom + 0.5)}
                          >
                            +
                          </button>
                          <button onClick={() => viewer.current?.close()}>
                            {bi('Close', 'बंद करें')}
                          </button>
                        </div>
                        <div className="photo-scroll">
                          <img
                            src={pages[pageNumber - 1] ?? photo}
                            alt={t('photo')}
                            referrerPolicy="no-referrer"
                            style={{ width: zoom * 100 + '%' }}
                          />
                        </div>
                      </dialog>
                    </>
                  )}
                  {state.reader === 'off' && (
                    <p role="status">{t('readerOffline')}</p>
                  )}
                  <p>{t('policy')}</p>
                  {consentAsked && can.owner && config && !config.consent && (
                    <div className="notice" role="alert">
                      <p>
                        {t('consent')}{' '}
                        <a
                          target="_blank"
                          rel="noreferrer"
                          href={'/' + locale + '/privacy'}
                        >
                          {bi('Privacy', 'गोपनीयता')}
                        </a>
                      </p>
                      <button
                        className="strong"
                        onClick={() =>
                          void work(async () => {
                            await act({
                              action: 'settings',
                              version,
                              config: settings.parse({
                                ...config,
                                consent: true,
                                externalProcessing: true,
                              }),
                            });
                            askConsent(false);
                            say(t('consentOn'));
                          })
                        }
                      >
                        {t('allowNow')}
                      </button>
                    </div>
                  )}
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
              {!demo && state.draft && !draft && (
                <button
                  onClick={() => {
                    const d = state.draft;
                    if (d) restore(d.payload, d);
                  }}
                >
                  {t('resume')}
                </button>
              )}
              {!demo && can.save && (
                <BillsToCount
                  owner
                  api={api}
                  counter={counter}
                  version={version}
                  bi={bi}
                  busy={busy}
                  refreshKey={handoffs}
                  onCounted={() => undefined}
                  onTakenBack={(back) => {
                    const sheet = (back as { sheet?: unknown }).sheet;
                    const parsed = draftPayload.safeParse(sheet);
                    if (parsed.success)
                      restore(
                        parsed.data as unknown as Draft & { expected?: number },
                      );
                    else
                      say(
                        bi(
                          'Bill taken back from the counter. Its worksheet was not kept; read the bill again.',
                          'बिल काउंटर से वापस लिया। वर्कशीट नहीं रखी थी; बिल फिर से पढ़ें।',
                        ),
                      );
                  }}
                />
              )}
              {state.stock.length > 0 && (
                <section className="stock-list">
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
                <h2 id="bill-review" tabIndex={-1}>
                  {t('lines')} <span>{data.lines.length}</span>
                  <button
                    type="button"
                    className="bill-jump"
                    onClick={() => jumpTo('bill-photo')}
                  >
                    {t('photo')} ↑
                  </button>
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    if (
                      (hasData || data.supplier || photo) &&
                      !window.confirm(t('confirmNew'))
                    )
                      return;
                    reset();
                    setDemo(true);
                    edit(sampleDemoBill('DEMO'));
                    count('4');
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
                      onChange={(e) => {
                        edit({ ...data, [k]: e.target.value });
                      }}
                      onBlur={(e) => {
                        if (k !== 'supplier') return;
                        const typed = e.target.value.trim().toUpperCase();
                        if (
                          !typed ||
                          state.suppliers.some(
                            (s) => s.name.toUpperCase() === typed,
                          )
                        )
                          return;
                        const coded = state.suppliers.find(
                          (s) => s.code === typed,
                        );
                        if (coded)
                          edit((prev) =>
                            prev.supplier.trim().toUpperCase() === typed
                              ? { ...prev, supplier: coded.name }
                              : prev,
                          );
                      }}
                    />
                  </label>
                ))}
                <datalist id="suppliers">
                  {state.suppliers.map((s) => (
                    <option
                      key={s.name}
                      value={s.name}
                      label={s.code || undefined}
                    />
                  ))}
                </datalist>
                <div className="field-with-link">
                  <label>
                    {t('rack')}
                    <select
                      disabled={demo}
                      value={data.rack}
                      onChange={(e) => edit({ ...data, rack: e.target.value })}
                    >
                      <option value="">{t('select')}</option>
                      {demo ? (
                        <option value="DEMO">DEMO</option>
                      ) : (
                        state.racks.map((r) => (
                          <option key={r.code}>{r.code}</option>
                        ))
                      )}
                    </select>
                  </label>
                  {!demo && !state.racks.length && can.design && (
                    <button
                      type="button"
                      className="field-link"
                      onClick={() => {
                        go('settings');
                        jumpTo('rack-code');
                      }}
                    >
                      {t('addRack')} →
                    </button>
                  )}
                </div>
              </div>
              <div className="match-strip">
                {data.supplier.trim() &&
                  state.suppliers
                    .filter(
                      (s) =>
                        s.code?.startsWith(
                          data.supplier.trim().toUpperCase(),
                        ) && s.name !== data.supplier,
                    )
                    .slice(0, 4)
                    .map((s) => (
                      <button
                        key={'code-' + s.name}
                        type="button"
                        onClick={() => edit({ ...data, supplier: s.name })}
                      >
                        {s.code} · {s.name}
                      </button>
                    ))}
                {data.supplier &&
                  nameMatches(
                    state.suppliers.map((s) => s.name),
                    data.supplier,
                  )
                    .filter((n) => n !== data.supplier)
                    .map((n) => (
                      <button
                        key={n}
                        onClick={() => edit({ ...data, supplier: n })}
                      >
                        {n}
                      </button>
                    ))}
              </div>
              {duplicates.length > 0 && (
                <p role="alert">
                  {bi(
                    'Check repeated serials before saving',
                    'सहेजने से पहले दोहराए क्रमांक जाँचें',
                  )}{' '}
                  · {duplicates.join(', ')}
                </p>
              )}
              <div className="sheet-switch">
                <button
                  type="button"
                  aria-pressed={!sheet}
                  onClick={() => {
                    showSheet(false);
                    expand(false);
                  }}
                >
                  {bi('Details', 'विवरण')}
                </button>
                <button
                  type="button"
                  aria-pressed={sheet}
                  onClick={() => showSheet(true)}
                >
                  {bi('Worksheet', 'तालिका')}
                </button>
                {(can.print || can.design) && (
                  <button
                    type="button"
                    aria-expanded={proof}
                    onClick={() => showProof(!proof)}
                  >
                    {bi('Sticker preview', 'स्टिकर नमूना')} · {cfg.w}×{cfg.h}
                  </button>
                )}
                {sheet ? (
                  <small>
                    {bi(
                      'Check the highlighted cells against the bill.',
                      'चिह्नित खाने बिल से मिलाएँ।',
                    )}
                  </small>
                ) : (
                  <small>{t('protect')}</small>
                )}
              </div>
              {proof && (can.print || can.design) && (
                <PurchaseProof
                  key={counter + ':' + device.version}
                  lines={data.lines}
                  checks={checks}
                  counter={counter}
                  shop={shop}
                  saved={device.profile}
                  settings={
                    enabled.settings && !demo
                      ? () => {
                          showProof(false);
                          go('settings');
                          jumpTo('label-roll');
                        }
                      : undefined
                  }
                  save={
                    can.design && !demo
                      ? (next) =>
                          void work(() =>
                            act({
                              action: 'printer',
                              counter,
                              version: device.version,
                              profile: next,
                            }),
                          )
                      : undefined
                  }
                />
              )}
              {sheet ? (
                <PurchaseSheet
                  key={revision}
                  lines={data.lines}
                  supplier={data.supplier}
                  stock={demo ? [] : state.stock}
                  checks={checks}
                  update={(lines) => edit((prev) => ({ ...prev, lines }))}
                  pending={flagPrices}
                  adjustExpected={(before, after) =>
                    count((current) =>
                      Number(current) === before ? String(after) : current,
                    )
                  }
                  wide={wide}
                  expand={expand}
                  details={(i, k) => {
                    showSheet(false);
                    expand(false);
                    goTo(i, k);
                  }}
                  terms={demo ? undefined : state.terms?.[supplierName]}
                  saveTerms={
                    !demo && can.owner && config
                      ? async (c) => {
                          await act({
                            action: 'settings',
                            version,
                            config: settings.parse({
                              ...config,
                              terms: { ...config.terms, [supplierName]: c },
                            }),
                          });
                        }
                      : undefined
                  }
                  photos={!demo && !!state.photos}
                  ownCodes={
                    demo || !can.save
                      ? undefined
                      : {
                          supplierCode: state.suppliers.find(
                            (x) =>
                              normalize(x.name) === normalize(data.supplier),
                          )?.code,
                          itemCodes: state.itemCodes ?? {},
                          lookup: async (supplier, articles, prefixes) =>
                            z
                              .object({
                                known: z.record(z.string(), z.string()),
                                next: z.record(z.string(), z.number()),
                              })
                              .parse(
                                await api({
                                  action: 'codes',
                                  supplier,
                                  articles,
                                  prefixes,
                                }),
                              ),
                          save:
                            can.owner && config
                              ? async (supplierCode, itemCodes) => {
                                  await act({
                                    action: 'settings',
                                    version,
                                    config: settings.parse({
                                      ...config,
                                      itemCodes,
                                    }),
                                  });
                                  const known = state.suppliers.find(
                                    (x) =>
                                      normalize(x.name) ===
                                      normalize(data.supplier),
                                  );
                                  if (!known) throw new Error('NEW_SUPPLIER');
                                  if (known.code !== supplierCode)
                                    await act({
                                      action: 'supplierCode',
                                      supplier: known.name,
                                      code: supplierCode,
                                    });
                                }
                              : undefined,
                        }
                  }
                  countColours={
                    !demo && can.read && config?.consent
                      ? async (data, expected) => {
                          try {
                            const r = z
                              .object({
                                colours: z.array(
                                  z.object({
                                    colour: z.string(),
                                    count: z.number(),
                                  }),
                                ),
                                unsure: z.boolean(),
                              })
                              .parse(
                                await api({
                                  action: 'colours',
                                  data,
                                  ...(expected ? { expected } : {}),
                                }),
                              );
                            return {
                              text: r.colours
                                .map((c) => c.colour + ' ' + c.count)
                                .join(', '),
                              unsure: r.unsure,
                            };
                          } catch {
                            return bi(
                              'AI could not count this photo. Type the colours and counts.',
                              'AI इस फ़ोटो से नहीं गिन पाया। रंग और गिनती लिखें।',
                            );
                          }
                        }
                      : undefined
                  }
                  processPhoto={work}
                />
              ) : (
                <div className="review-list">
                  {data.lines.map((line, i) => {
                    const check = checks[i];
                    const result = review?.lines[i] ?? check?.result;
                    const problem = !!check?.bad.size && hasData;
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
                    const matches =
                      active === i
                        ? supplierItems(
                            catalogue?.key === lookupKey &&
                              catalogue.stock.length
                              ? catalogue.stock
                              : state.stock,
                            data.supplier,
                            line,
                          )
                        : [];
                    const prior =
                      matches.length === 1
                        ? matches[0]?.pack
                        : matches.length === 0
                          ? supplier?.defaults[normalize(line.name)]
                          : undefined;
                    return (
                      <section
                        key={i}
                        className="reviewRow"
                        data-active={active === i}
                        data-problem={problem}
                      >
                        <button
                          className="row-summary"
                          type="button"
                          aria-expanded={active === i}
                          onClick={() => goTo(i)}
                        >
                          <b>{line.sr || String(i + 1).padStart(2, '0')}</b>
                          <strong>
                            {line.name ||
                              (line.article
                                ? t('article') + ' ' + line.article
                                : bi('Item details', 'सामान का विवरण'))}
                          </strong>
                          <span>
                            {line.quantity && line.cost
                              ? line.quantity + ' × ₹' + line.cost
                              : line.article}
                          </span>
                          <span>
                            {result
                              ? '₹' + rupees(result.goods)
                              : goods(line) !== undefined
                                ? '₹' + rupees(goods(line))
                                : ''}
                          </span>
                          <span>
                            {problem
                              ? bi('Check', 'जाँचें')
                              : result
                                ? bi('Checked', 'जाँचा')
                                : bi('Edit', 'भरें')}
                          </span>
                        </button>
                        {active === i && (
                          <div className="row-editor">
                            <div
                              className="billGrid"
                              onKeyDown={(e) => {
                                if (
                                  e.key !== 'Enter' ||
                                  e.nativeEvent.isComposing ||
                                  !(e.target instanceof HTMLInputElement)
                                )
                                  return;
                                e.preventDefault();
                                const next = i + (e.shiftKey ? -1 : 1);
                                if (next < 0 || next >= 250) return;
                                if (next === data.lines.length) {
                                  if (!Object.values(line).some(Boolean))
                                    return;
                                  edit({
                                    ...data,
                                    lines: [...data.lines, empty],
                                  });
                                }
                                goTo(next, e.target.dataset.key as keyof Row);
                              }}
                            >
                              {fields.map((k) => (
                                <label key={k}>
                                  {t(k)}
                                  {k === 'unit' ? (
                                    <select
                                      id={'purchase-' + i + '-' + k}
                                      aria-invalid={
                                        problem && check?.bad.has(k)
                                      }
                                      value={line[k]}
                                      onChange={(e) =>
                                        update(k, e.target.value)
                                      }
                                    >
                                      <option value="">{t('select')}</option>
                                      {(
                                        [
                                          'piece',
                                          'packet',
                                          'dozen',
                                          'box',
                                        ] as const
                                      ).map((u) => (
                                        <option value={u} key={u}>
                                          {t(u)}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <input
                                      id={'purchase-' + i + '-' + k}
                                      data-key={k}
                                      aria-invalid={
                                        problem && check?.bad.has(k)
                                      }
                                      value={line[k]}
                                      inputMode={
                                        [
                                          'sr',
                                          'name',
                                          'article',
                                          'colour',
                                        ].includes(k)
                                          ? 'text'
                                          : 'decimal'
                                      }
                                      placeholder={
                                        k === 'stickers'
                                          ? String(result?.stickers ?? '')
                                          : k === 'rate'
                                            ? rupees(result?.rate)
                                            : k === 'pack' &&
                                                line.unit === 'dozen'
                                              ? '12'
                                              : ''
                                      }
                                      onChange={(e) =>
                                        update(k, e.target.value)
                                      }
                                    />
                                  )}
                                </label>
                              ))}
                              <button
                                aria-label={t('remove')}
                                disabled={data.lines.length === 1}
                                onClick={() => {
                                  edit({
                                    ...data,
                                    lines: data.lines.filter((_, j) => i !== j),
                                  });
                                  selectRow(Math.min(i, data.lines.length - 2));
                                }}
                              >
                                ×
                              </button>
                            </div>
                            {problem && check && (
                              <p className="row-warning">
                                {bi('Check', 'जाँचें')} ·{' '}
                                {[...check.bad].map((k) => t(k)).join(' · ')}
                              </p>
                            )}
                            {matches.length > 0 && (
                              <div className="match-strip">
                                <small>
                                  {bi(
                                    'Previous purchases · verify before reusing',
                                    'पिछली खरीद · मिलाकर चुनें',
                                  )}
                                </small>
                                {matches.map((item) => (
                                  <button
                                    key={item.sku}
                                    type="button"
                                    onClick={() =>
                                      edit({
                                        ...data,
                                        lines: data.lines.map((l, j) =>
                                          i !== j
                                            ? l
                                            : {
                                                ...l,
                                                name: item.name,
                                                article:
                                                  item.article ?? l.article,
                                                colour: item.colour ?? l.colour,
                                              },
                                        ),
                                      })
                                    }
                                  >
                                    {item.sku} · {item.name} · {item.article}{' '}
                                    {item.colour} · {item.rack}
                                  </button>
                                ))}
                              </div>
                            )}
                            <div className="match-strip">
                              {check &&
                                (['cost', 'quantity'] as const).map(
                                  (k) =>
                                    check.hints[k] && (
                                      <button
                                        key={k}
                                        onClick={() =>
                                          update(k, check.hints[k] ?? '')
                                        }
                                      >
                                        {bi('From line total', 'राशि से')} ·{' '}
                                        {t(k)} {check.hints[k]}
                                      </button>
                                    ),
                                )}
                              {nameMatches(
                                state.stock.map((p) => p.name),
                                line.name,
                              )
                                .filter((n) => n !== line.name)
                                .map((n) => (
                                  <button
                                    key={n}
                                    onClick={() => update('name', n)}
                                  >
                                    {n}
                                  </button>
                                ))}
                              {i > 0 &&
                                !line.name &&
                                data.lines[i - 1]?.name && (
                                  <button
                                    onClick={() =>
                                      update(
                                        'name',
                                        data.lines[i - 1]?.name ?? '',
                                      )
                                    }
                                  >
                                    {bi('Same item as above', 'ऊपर वाला सामान')}
                                  </button>
                                )}
                            </div>
                            {typeof prior === 'number' && !line.pack && (
                              <button
                                onClick={() => update('pack', String(prior))}
                              >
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
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
              <div className="flexLine">
                <button
                  disabled={data.lines.length >= 250}
                  onClick={() => {
                    edit({ ...data, lines: [...data.lines, empty] });
                    goTo(data.lines.length);
                  }}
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
              {review?.differences.map((x) => (
                <p key={x.unit} role="alert">
                  {t(x.unit)} · {bi('Printed', 'बिल')} {x.printed} ·{' '}
                  {bi('Entered', 'दर्ज')} {x.actual}{' '}
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm(
                          bi(
                            'Ignore this AI subtotal only if you checked the printed bill. Continue?',
                            'बिल जाँच लिया है? केवल तब यह AI उप-योग हटाएँ।',
                          ),
                        )
                      ) {
                        const totals = Object.fromEntries(
                          Object.entries(data.printedQuantities ?? {}).filter(
                            ([key]) => key !== x.unit,
                          ),
                        );
                        edit({ ...data, printedQuantities: totals });
                      }
                    }}
                  >
                    {bi('Incorrect subtotal read', 'उप-योग गलत पढ़ा')}
                  </button>
                </p>
              ))}
              {review?.mismatch ? (
                <p role="alert">{t('mismatch')}</p>
              ) : review && !review.input ? (
                !data.rack.trim() ? (
                  <p role="alert">
                    {bi(
                      'Select or create a storage Rack above before saving.',
                      'सेव करने से पहले ऊपर एक रैक (Rack) चुनें या बनाएं।',
                    )}{' '}
                    {!demo && !state.racks.length && can.design && (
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
              {review && (
                <small>
                  {bi(
                    'This purchase adds stock. If you received it in ERP, print from that receipt instead.',
                    'इस खरीद से स्टॉक बढ़ेगा। ERP में माल ले चुके हैं तो उसी रसीद से लेबल प्रिंट करें।',
                  )}
                </small>
              )}
              {sheet && pendingPrices && (
                <small role="status">
                  {bi(
                    'Apply or clear the preview prices before saving.',
                    'सेव करने से पहले दाम लागू करें या पूर्वावलोकन हटाएँ।',
                  )}
                </small>
              )}
              {!demo && can.save && state.online && (
                <fieldset className="list-online">
                  <legend>
                    {bi(
                      'After saving, put these items online',
                      'सेव के बाद ये आइटम ऑनलाइन डालें',
                    )}
                  </legend>
                  {!state.online.ready ? (
                    <small>
                      {bi(
                        'Your website is not set up yet. ',
                        'आपकी वेबसाइट अभी सेट नहीं है। ',
                      )}
                      <a href={'/' + locale + '/website?shop=' + org}>
                        {bi('Set it up →', 'सेट करें →')}
                      </a>
                    </small>
                  ) : (
                    <>
                      {state.online.retail &&
                        (state.online.auto ? (
                          <small>
                            {bi(
                              'Shop website: new items go on it by themselves.',
                              'शॉप वेबसाइट: नए आइटम अपने-आप जुड़ते हैं।',
                            )}
                          </small>
                        ) : (
                          <label>
                            <input
                              type="checkbox"
                              checked={listOn.retail}
                              onChange={(e) =>
                                chooseListing({
                                  ...listOn,
                                  retail: e.target.checked,
                                })
                              }
                            />
                            {bi('Shop website', 'शॉप वेबसाइट')}
                          </label>
                        ))}
                      {state.online.trade && (
                        <label>
                          <input
                            type="checkbox"
                            checked={listOn.trade}
                            onChange={(e) =>
                              chooseListing({
                                ...listOn,
                                trade: e.target.checked,
                              })
                            }
                          />
                          {bi('Trade portal', 'ट्रेड पोर्टल')}
                        </label>
                      )}
                      {!state.online.retail && !state.online.trade && (
                        <small>
                          {bi(
                            'Switch on your shop website or trade portal in Website settings to list from here.',
                            'यहाँ से लिस्ट करने के लिए वेबसाइट सेटिंग में शॉप वेबसाइट या ट्रेड पोर्टल चालू करें।',
                          )}
                        </small>
                      )}
                    </>
                  )}
                </fieldset>
              )}
              <div className="flexLine purchase-actions">
                <div className="purchase-check">
                  {hasData && issues.length ? (
                    <button
                      className="check-next"
                      onClick={() => {
                        const i =
                          issues.find((n) => n > active) ?? issues[0] ?? 0;
                        goTo(i, [...(checks[i]?.bad ?? [])][0]);
                      }}
                    >
                      {bi('Check rows', 'पंक्तियाँ जाँचें')} · {issues.length} →
                    </button>
                  ) : (
                    <strong>
                      {t('payable')} ·{' '}
                      {review ? '₹' + rupees(review.payable) : '—'}
                    </strong>
                  )}
                  <small>
                    {review
                      ? t('result', {
                          pieces: review.lines.reduce(
                            (n, r) => n + r.pieces,
                            0,
                          ),
                          stickers: review.stickers,
                        })
                      : bi('Review before saving', 'सहेजने से पहले जाँचें')}
                  </small>
                </div>
                {can.read && !demo && (
                  <button
                    onClick={() =>
                      void work(async () => {
                        resume(
                          id.extend({ version: z.number() }).parse(
                            await api({
                              action: 'draft',
                              id: draft?.id,
                              version: draft?.version ?? 0,
                              // Photos stay on this device until the bill is saved.
                              payload: {
                                ...data,
                                lines: data.lines.map((l) => ({
                                  ...l,
                                  photo: undefined,
                                })),
                                expected: Number(expected),
                              },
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
                {demo ? (
                  <button
                    className="strong"
                    type="button"
                    disabled={
                      (sheet && pendingPrices) ||
                      !review?.input ||
                      review.mismatch ||
                      data.lines.length !== 4 ||
                      review.payable !== 340000
                    }
                    onClick={() =>
                      say(
                        bi(
                          'Practice complete. No stock added. Start a new bill for a real purchase.',
                          'अभ्यास पूरा। स्टॉक नहीं बदला। असली खरीद के लिए नया बिल शुरू करें।',
                        ),
                      )
                    }
                  >
                    {bi('Check practice bill', 'अभ्यास बिल जाँचें')}
                  </button>
                ) : (
                  can.save && (
                    <>
                      {!demo && state.online && (
                        <button
                          title={bi(
                            'Staff count and print without seeing the supplier or prices',
                            'स्टाफ सप्लायर या दाम देखे बिना गिनकर प्रिंट करेगा',
                          )}
                          disabled={
                            (sheet && pendingPrices) ||
                            !review?.input ||
                            review.mismatch ||
                            review.stickers > 5000
                          }
                          onClick={() =>
                            void work(async () => {
                              if (!review?.input) return;
                              await api({
                                action: 'handoff',
                                counter,
                                input: review.input,
                                ...(draft ? { draft: draft.id } : {}),
                                sheet: draftPayload.parse({
                                  ...data,
                                  ...(Number(expected) > 0
                                    ? { expected: Number(expected) }
                                    : {}),
                                }),
                              });
                              playSfx('success');
                              sent((n) => n + 1);
                              reset();
                              say(
                                bi(
                                  `Sent to ${counter}. Staff there will see it under Print queue → Bills to count, with items and quantities only.`,
                                  `${counter} पर भेजा। वहाँ स्टाफ को प्रिंट कतार → गिनने के बिल में केवल आइटम और मात्रा दिखेगी।`,
                                ),
                              );
                            })
                          }
                        >
                          {bi(
                            'Send to counter for counting',
                            'गिनती के लिए काउंटर भेजें',
                          )}
                        </button>
                      )}
                      <button
                        className="strong"
                        disabled={
                          (sheet && pendingPrices) ||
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
                            const added = await attachPhotos(saved.lines);
                            const listed = await listOnline(saved.lines);
                            playSfx('success');
                            resume(undefined);
                            await refresh();
                            if (can.print && saved.stickers) go('queue');
                            else
                              say(
                                t('result', {
                                  pieces: saved.pieces,
                                  stickers: saved.stickers,
                                }),
                              );
                            const photoNote = !added.tried
                              ? ''
                              : added.failed
                                ? bi(
                                    `Bill saved. ${added.done} of ${added.tried} photos added to the catalogue; add the rest from Catalogue.`,
                                    `बिल सेव। ${added.tried} में से ${added.done} फ़ोटो कैटलॉग में जुड़ीं; बाकी कैटलॉग से जोड़ें।`,
                                  )
                                : bi(
                                    `Bill saved. ${added.done === 1 ? '1 photo' : added.done + ' photos'} added to the catalogue.`,
                                    `बिल सेव। ${added.done} फ़ोटो कैटलॉग में जुड़ीं।`,
                                  );
                            if (photoNote || listed)
                              say(
                                [
                                  photoNote || bi('Bill saved.', 'बिल सेव।'),
                                  listed,
                                ]
                                  .filter(Boolean)
                                  .join(' '),
                              );
                          })
                        }
                      >
                        {t(can.print ? 'save' : 'only')}
                      </button>
                    </>
                  )
                )}
              </div>
            </div>
          </div>
        )}
        {tab === 'queue' && can.print && (
          <div className="single">
            <h1>{t('queue')}</h1>
            {!demo && !can.save && (
              <BillsToCount
                api={api}
                counter={counter}
                version={version}
                bi={bi}
                busy={busy}
                onCounted={(done) =>
                  void work(async () => {
                    playSfx('success');
                    await refresh();
                    say(
                      t('result', {
                        pieces: done.pieces,
                        stickers: done.stickers,
                      }),
                    );
                  })
                }
              />
            )}
            <div className="print-route">
              <strong>
                {counter} · {cfg.symbology?.toUpperCase()} · {cfg.w} × {cfg.h}{' '}
                mm · {cfg.cols} {bi('across', 'कॉलम')}
              </strong>
              {enabled.settings && (
                <button
                  onClick={() => {
                    go('settings');
                    jumpTo('label-roll');
                  }}
                >
                  {bi('Printer setup', 'प्रिंटर सेट करें')}
                </button>
              )}
            </div>
            {can.design &&
              !state.jobs.some((j) => j.state === 'sending') &&
              state.jobs
                .filter((j) => j.state === 'ready')
                .slice(0, 1)
                .map((job) => (
                  <QueueAlignment
                    key={
                      counter +
                      ':' +
                      device.version +
                      ':' +
                      job.id +
                      ':' +
                      job.version
                    }
                    saved={d}
                    job={job}
                    shop={shop}
                    save={(next) =>
                      void work(() =>
                        act({
                          action: 'printer',
                          counter,
                          version: device.version,
                          profile: next,
                        }),
                      )
                    }
                  />
                ))}
            {!device.verified && state.jobs.length > 0 && (
              <p className="check-paper">
                {bi(
                  'Check the paper size and scan a test sticker. Confirm only what printed correctly.',
                  'पेपर का आकार जाँचें और टेस्ट स्टिकर स्कैन करें। केवल सही छपे स्टिकर की पुष्टि करें।',
                )}
              </p>
            )}
            {receipt && <p className="labelStatus">{t('result', receipt)}</p>}
            {!state.jobs.length && (
              <div className="queue-empty">
                <p>{t('empty')}</p>
                <small>
                  {bi(
                    'Stickers appear here after you save a purchase or a quick label.',
                    'खरीद या जल्दी लेबल सेव करने के बाद स्टिकर यहाँ दिखेंगे।',
                  )}
                </small>
                {enabled.purchase && (
                  <button onClick={() => go('purchase')}>
                    {bi('Go to Purchase', 'खरीद पर जाएँ')}
                  </button>
                )}
              </div>
            )}
            {start.job &&
              start.counter === counter &&
              !state.jobs.some((j) => j.id === start.job) && (
                <p role="status">
                  {bi(
                    'The linked batch is not on this page. Check the counter and earlier jobs before printing.',
                    'दिया गया बैच इस पेज पर नहीं है। प्रिंट करने से पहले काउंटर और पुराने काम जाँचें।',
                  )}
                </p>
              )}
            {state.jobs.length > 0 && (
              <div
                className="tags-each"
                role="group"
                aria-label={bi('Tags per piece', 'हर पीस पर टैग')}
              >
                <span>{bi('Tags per piece', 'हर पीस पर टैग')}</span>
                {([1, 2, 3] as const).map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={tags === n}
                    disabled={state.jobs.some((j) => j.state === 'sending')}
                    onClick={() => chooseTags(n)}
                  >
                    {n === 1
                      ? '1'
                      : n === 2
                        ? bi('2 · inside + outside', '2 · अंदर + बाहर')
                        : '3'}
                  </button>
                ))}
                {tags > 1 && (
                  <small>
                    {bi(
                      `Count complete sets of ${tags} after a jam. Discard a partial set and reprint it. Stock stays unchanged.`,
                      `पेपर अटके तो ${tags} के पूरे सेट गिनें। अधूरा सेट अलग करके फिर छापें। स्टॉक नहीं बदलेगा।`,
                    )}
                  </small>
                )}
              </div>
            )}
            {state.jobs.map((job) => (
              <section
                className="batch"
                key={job.id}
                aria-current={job.id === start.job ? 'true' : undefined}
              >
                <div>
                  {job.id === start.job && (
                    <strong className="linked-batch">
                      {bi('Selected batch', 'चुना हुआ बैच')} · {counter}
                    </strong>
                  )}
                  <h3>
                    {job.snapshot[0]?.p.item} · {job.total} {t('stickers')}
                    {tags > 1 &&
                      job.state === 'ready' &&
                      ' × ' +
                        tags +
                        ' = ' +
                        job.total * tags +
                        ' ' +
                        bi('labels', 'लेबल')}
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
                      {tags > 1 && (
                        <p>
                          {bi(
                            `Check for complete sets of ${tags} before confirming. Stop the job if any are missing.`,
                            `पुष्टि से पहले ${tags} के पूरे सेट गिनें। कोई कम है तो काम रोकें।`,
                          )}
                        </p>
                      )}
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
                      <Reprint
                        tags={sentTags[job.id]}
                        job={job}
                        onQueue={(recovered, rowStart) =>
                          void work(() =>
                            act({
                              action: 'reprint',
                              id: job.id,
                              counter,
                              recovered,
                              rowStart,
                            }),
                          )
                        }
                      />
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
                <BatchProof
                  key={job.version + ':' + device.version}
                  cfg={cfg}
                  job={job}
                />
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
                pack: kind === 'rack' ? 1 : Number(v('pack')),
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
                <select
                  name="kind"
                  id="quick-kind"
                  value={quickKind}
                  onChange={(e) => pickKind(e.target.value)}
                >
                  {['quick', 'bag', 'carton', 'rack', 'legacy'].map((k) => (
                    <option value={k} key={k}>
                      {t(k)}
                    </option>
                  ))}
                </select>
              </label>
              {(quickKind === 'rack'
                ? ['name', 'stickers']
                : ['name', 'detail', 'source', 'rate', 'pack', 'stickers']
              ).map((k) =>
                k === 'name' && quickKind === 'rack' ? (
                  <label key={k}>
                    {t('pickRack')}
                    <select
                      name="name"
                      required
                      defaultValue={savedRack || undefined}
                    >
                      {state.racks.map((r) => (
                        <option key={r.code}>{r.code}</option>
                      ))}
                    </select>
                    {!state.racks.length && <small>{t('noRacks')}</small>}
                  </label>
                ) : (
                  <label key={k}>
                    {t(k)}
                    <input
                      name={k}
                      required={k === 'name'}
                      defaultValue={['pack', 'stickers'].includes(k) ? '1' : ''}
                    />
                  </label>
                ),
              )}
              <button
                className="strong"
                disabled={quickKind === 'rack' && !state.racks.length}
              >
                {t('create')}
              </button>
              {quickKind === 'rack' && enabled.settings && (
                <button
                  type="button"
                  onClick={() => {
                    go('settings');
                    jumpTo('rack-code');
                  }}
                >
                  {t('addRack')}
                </button>
              )}
            </section>
          </form>
        )}
        {tab === 'settings' && enabled.settings && (
          <div className="single label-preferences">
            <div className="settings-head">
              <h1>{t('settings')}</h1>
              <div className="preference-links">
                <ManualLink shop={org} topic="ai_labels" />
                <button type="button" onClick={() => jumpTo('label-roll')}>
                  {bi('Size & printer', 'आकार और प्रिंटर')}
                </button>
                <button type="button" onClick={() => jumpTo('label-align')}>
                  {bi('Align', 'एलाइन')}
                </button>
                <button type="button" onClick={() => jumpTo('rack-code')}>
                  {bi('Racks', 'रैक')}
                </button>
                {config && (
                  <button type="button" onClick={() => jumpTo('shop-rules')}>
                    {bi('Shop rules', 'दुकान नियम')}
                  </button>
                )}
              </div>
              <ExpertHelp topic="labels" compact />
            </div>
            <LabelTwin
              hi={locale === 'hi'}
              org={org}
              shop={shop}
              counter={counter}
              profile={d}
              version={device.version}
              readerReady={state.reader === 'configured' && !!config?.consent}
              canSave={can.design}
              owner={can.owner}
              act={act}
              read={api}
              sample={state.stock[0]}
              openPurchase={() => go('purchase')}
              openRules={() => jumpTo('shop-rules')}
              rules={config ? { config, version } : undefined}
              coded={state.coded}
            />
            <LabelStudio
              shop={shop}
              counter={counter}
              savedProfile={d}
              deviceVersion={device.version}
              printers={printers}
              locale={locale}
              onSelectCounter={(next) => choose(next)}
              onFoundPrinters={(names) => found(names)}
              onSaveProfile={async (parsed) => {
                await act({
                  action: 'printer',
                  counter,
                  version: device.version,
                  profile: parsed,
                });
              }}
              onBrowserPrint={async (previewCfg, previewJobs) => {
                flushSync(() => spool({ cfg: previewCfg, jobs: previewJobs }));
                try {
                  await printDocument(document, frame);
                } finally {
                  spool(undefined);
                }
              }}
              onWork={work}
              onSay={say}
            />
            <form
              className="flexLine"
              onSubmit={form(async (f) => {
                let code;
                try {
                  code = savedRackCode(
                    String(f.get('floor')),
                    String(f.get('rack')),
                    String(f.get('box')),
                  );
                } catch {
                  throw new Error('INVALID_RACK_INPUT');
                }
                await act({ action: 'rack', code });
                selectRack(code);
                playSfx('success');
              })}
            >
              <label>
                {t('code')}
                <input
                  id="rack-code"
                  name="rack"
                  maxLength={80}
                  required
                  placeholder="A1, TEST-R01"
                />
              </label>
              <label>
                {t('floor')}
                <input name="floor" placeholder={t('floorHint')} />
              </label>
              <label>
                {t('boxNumber')}
                <input name="box" placeholder={t('boxHint')} />
              </label>
              <button className="strong">{t('addRack')}</button>
              {savedRack && (
                <div role="status" className="rack-result">
                  <strong>
                    {t('saved')} · {savedRack}
                  </strong>
                  {can.print &&
                    state.racks.some((r) => r.code === savedRack) && (
                      <button
                        type="button"
                        onClick={() => {
                          pickKind('rack');
                          go('quick');
                          say('');
                          jumpTo('quick-kind');
                        }}
                      >
                        {bi('Make rack label', 'रैक लेबल बनाएँ')}
                      </button>
                    )}
                </div>
              )}
              {error && !shopFeedback && notice && (
                <small role="alert" className="rack-error">
                  {notice}
                </small>
              )}
            </form>
            {state.suppliers.length > 0 && (
              <form
                className="flexLine"
                onSubmit={form(async (f) => {
                  await act({
                    action: 'supplierCode',
                    supplier: String(f.get('supplier')),
                    code: String(f.get('code')).trim().toUpperCase(),
                  });
                  playSfx('success');
                })}
              >
                <label>
                  {bi('Supplier', 'विक्रेता')}
                  <select name="supplier" required>
                    {state.suppliers.map((s) => (
                      <option key={s.name} value={s.name}>
                        {s.code ? s.code + ' · ' : ''}
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {bi('Short code', 'शॉर्ट कोड')}
                  <input
                    name="code"
                    maxLength={12}
                    pattern="[A-Za-z0-9\-]{0,12}"
                    autoCapitalize="characters"
                    placeholder="KP1"
                  />
                </label>
                <button className="strong">
                  {bi('Save supplier code', 'विक्रेता कोड सेव करें')}
                </button>
                <small>
                  {bi(
                    'Type the code on a purchase bill and it fills in the supplier. Leave it empty to remove a code.',
                    'खरीद बिल पर कोड लिखें, विक्रेता का नाम भर जाएगा। कोड हटाने के लिए खाली छोड़ें।',
                  )}
                </small>
              </form>
            )}
            <details style={{ marginBlock: '10px' }}>
              <summary>
                {bi(
                  '1-page store visit printer checklist (TSC / TVS / Zebra / Xprinter)',
                  'दुकान सेटअप चेकलिस्ट (TSC / TVS / Zebra / Xprinter)',
                )}
              </summary>
              <ol>
                <li>
                  {bi(
                    'No QZ Tray yet? Choose "Browser / Windows Driver / PDF" and click "Print 1 test sticker" right away.',
                    'QZ Tray नहीं है? "Browser / PDF" चुनें और तुरंत 1 टेस्ट स्टिकर प्रिंट करें।',
                  )}
                </li>
                <li>
                  {bi(
                    'Using Zebra printers? Switch Printer language to ZPL II and match 203 or 300 DPI.',
                    'Zebra प्रिंटर के लिए ZPL II चुनें और 203 या 300 DPI मिलाएँ।',
                  )}
                </li>
                <li>
                  {bi(
                    'Print 1 calibration ruler or test sticker, adjust X/Y offsets by ±0.5 mm, then Save profile.',
                    '1 कैलिब्रेशन रूलर या टेस्ट स्टिकर प्रिंट करें, ±0.5 mm सेट करें और सेव करें।',
                  )}
                </li>
              </ol>
            </details>
            {config && (
              <form
                key={'shop' + version}
                id="shop-rules"
                tabIndex={-1}
                onSubmit={form(async (f) => {
                  const grants = Object.fromEntries(
                    roles.map((r) => [r, f.getAll(r)]),
                  );
                  const nextSettings = settings.parse({
                    margin: f.get('margin') ? Number(f.get('margin')) : null,
                    paidLimit: Number(f.get('limit')),
                    consent: f.has('consent'),
                    externalProcessing:
                      f.has('consent') &&
                      (!config.consent || !!config.externalProcessing),
                    grants,
                  });
                  await act({
                    action: 'settings',
                    version,
                    config: nextSettings,
                    key: String(f.get('key') || '').toUpperCase() || undefined,
                  });
                })}
              >
                <h3>{t('shop')}</h3>
                <div className="billGrid shopFields">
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
                <div className="readerPermission">
                  <div>
                    <label className="check">
                      <input
                        type="checkbox"
                        name="consent"
                        defaultChecked={config.consent}
                      />
                      {t('allow')}
                    </label>
                    <small>
                      {t('consent')}{' '}
                      <a
                        href={'/' + locale + '/privacy'}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {bi('Privacy', 'गोपनीयता')}
                      </a>
                    </small>
                  </div>
                  {state.renewConsent && (
                    <button
                      type="button"
                      onClick={() =>
                        void work(async () => {
                          if (
                            !window.confirm(
                              t('consent') +
                                ' ' +
                                bi(
                                  'Allow automatic backup when reading fails?',
                                  'बिल न पढ़ने पर दूसरी सेवा को अनुमति दें?',
                                ),
                            )
                          )
                            return;
                          await act({
                            action: 'settings',
                            version,
                            config: settings.parse({
                              ...config,
                              externalProcessing: true,
                            }),
                          });
                        }, true)
                      }
                    >
                      {bi('Update permission', 'अनुमति बदलें')}
                    </button>
                  )}
                </div>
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
                <div className="flexLine readerActions">
                  <button className="strong">{t('saveSettings')}</button>
                  {config.consent && state.reader === 'configured' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        const form = e.currentTarget.form;
                        if (!form || !new FormData(form).has('consent')) {
                          setShopFeedback(true);
                          showError(true);
                          say(t('aiConsent'));
                          return;
                        }
                        if (!window.confirm(t('probeCost'))) return;
                        void work(async () => {
                          const { ok, reason } = z
                            .object({
                              ok: z.boolean(),
                              reason: z.string().optional(),
                            })
                            .parse(await api({ action: 'probe' }));
                          showError(!ok);
                          playSfx(ok ? 'success' : 'warn');
                          say(
                            ok
                              ? bi(
                                  '✓ Matched · 2 × ₹100 = ₹200',
                                  '✓ सही · 2 × ₹100 = ₹200',
                                )
                              : reason === 'out_of_credit_or_busy' ||
                                  reason === 'busy'
                                ? t('readerBusy')
                                : reason === 'timed_out'
                                  ? t('aiTimeout')
                                  : reason === 'wrong_answer' ||
                                      reason === 'unreadable_reply'
                                    ? t('readerUnreadable')
                                    : t('readerOffline'),
                          );
                        }, true);
                      }}
                    >
                      {t('provider')}
                    </button>
                  )}
                  {shopFeedback && (busy || notice) && (
                    <p
                      ref={shopStatus}
                      className="labelStatus"
                      data-error={error}
                      role="status"
                    >
                      {busy ? t('working') : notice}
                    </p>
                  )}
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
