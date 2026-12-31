'use client';

import '../landing.css';
import './demo.css';

import { SETUP_ITEMS } from '@mba/contracts';
import { qrSvg } from '@mba/labels';
import Image from 'next/image';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { SymbolIcon } from '../billing/symbol';
import { Icon } from '../icon';
import { computeTraderRoi, NEWVORA_CONTACT } from '../trader-model';

/* The live demo (owner, 31 Dec): every tool shown working on a sample shop,
   in the browser only. Nothing here reads or writes a real shop's data, and
   every claim matches what the product does today. No customer logos,
   stories or reviews until real ones exist. */

export type T = (en: string, hi: string) => string;

export const rupees = (n: number) =>
  '₹' + Math.round(n).toLocaleString('en-IN');

/** Reveal a block once it scrolls into view; instant with reduced motion. */
export function useReveal<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const [shown, show] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (
      typeof IntersectionObserver === 'undefined' ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      show(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          show(true);
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px -12% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, shown] as const;
}

/** Count a number up when it changes or first shows. */
export function CountUp({
  value,
  format = (n: number) => Math.round(n).toLocaleString('en-IN'),
  run = true,
  start = 0,
}: {
  value: number;
  format?: (n: number) => string;
  run?: boolean;
  /** Where the first count begins; pass the value itself to show it at once. */
  start?: number;
}) {
  const [now, set] = useState(start);
  const from = useRef(start);
  useEffect(() => {
    if (!run) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      set(value);
      from.current = value;
      return;
    }
    const start = performance.now(),
      a = from.current,
      span = 900;
    let frame = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / span),
        ease = 1 - Math.pow(1 - k, 3);
      set(a + (value - a) * ease);
      if (k < 1) frame = requestAnimationFrame(tick);
      else from.current = value;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, run]);
  return <>{format(now)}</>;
}

/** A row that drifts sideways and speeds up while the page is scrolled. */
export function Drift({
  children,
  reverse = false,
  className,
}: {
  children: ReactNode;
  reverse?: boolean;
  className: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = track.current;
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const anim = el.animate(
      [{ transform: 'translateX(0)' }, { transform: 'translateX(-50%)' }],
      {
        duration: 42000,
        iterations: Infinity,
        direction: reverse ? 'reverse' : 'normal',
      },
    );
    let last = scrollY,
      boost = 1,
      frame = 0;
    const onScroll = () => {
      const speed = Math.min(6, 1 + Math.abs(scrollY - last) / 14);
      last = scrollY;
      boost = Math.max(boost, speed);
    };
    const settle = () => {
      boost = 1 + (boost - 1) * 0.92;
      anim.playbackRate = boost;
      frame = requestAnimationFrame(settle);
    };
    frame = requestAnimationFrame(settle);
    addEventListener('scroll', onScroll, { passive: true });
    return () => {
      removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
      anim.cancel();
    };
  }, [reverse]);
  return (
    <div className={className} aria-hidden="true">
      <div className="dm-track" ref={track}>
        <div className="dm-copy">{children}</div>
        <div className="dm-copy">{children}</div>
      </div>
    </div>
  );
}

export function Reveal({
  children,
  className = '',
  as: Tag = 'section',
  id,
  label,
}: {
  children: (shown: boolean) => ReactNode;
  className?: string;
  as?: 'section' | 'div';
  id?: string;
  label?: string;
}) {
  const [ref, shown] = useReveal<HTMLDivElement>();
  return (
    <Tag
      ref={ref}
      id={id}
      aria-label={label}
      className={className + ' dm-reveal' + (shown ? ' is-in' : '')}
    >
      {children(shown)}
    </Tag>
  );
}

/* ---------------- Sample shop ---------------- */

const SAMPLE_BILL = [
  { sku: 'KN-2041', name: 'Kundan necklace set', pieces: 12, rate: 36000 },
  { sku: 'JH-1180', name: 'Pearl jhumka', pieces: 24, rate: 8500 },
  { sku: 'BG-0712', name: 'Antique bangle pair', pieces: 6, rate: 12000 },
  { sku: 'RG-3305', name: 'AD finger ring', pieces: 48, rate: 2200 },
];

/** Newvora's own compact label QR: SKU, price in paise, pieces. */
export const labelCode = (sku: string, rate: number, pieces = 1) =>
  JSON.stringify({ s: sku, r: rate * 100, q: pieces });

export function Qr({ text, size = 72 }: { text: string; size?: number }) {
  const svg = useMemo(() => qrSvg(text).svg, [text]);
  return (
    <span
      className="dm-qr"
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

/* ---------------- Demos ---------------- */

export function BillToLabels({ t }: { t: T }) {
  const [rows, setRows] = useState(0);
  const [printed, setPrinted] = useState(false);
  const timer = useRef<number[]>([]);
  useEffect(() => () => timer.current.forEach(clearTimeout), []);
  const read = () => {
    setPrinted(false);
    setRows(0);
    timer.current.forEach(clearTimeout);
    timer.current = SAMPLE_BILL.map((_, i) =>
      window.setTimeout(() => setRows(i + 1), 450 * (i + 1)),
    );
  };
  const done = rows === SAMPLE_BILL.length;
  return (
    <div className="dm-stage-grid">
      <div className="dm-paper-bill">
        <div className="dm-paper-head">
          <b>{t('Supplier bill · photo', 'सप्लायर बिल · फ़ोटो')}</b>
          <span>#SB-7731</span>
        </div>
        {SAMPLE_BILL.map((r, i) => (
          <div
            key={r.sku}
            className={'dm-bill-row' + (i < rows ? ' read' : '')}
          >
            <span>{r.name}</span>
            <span>{r.pieces} pcs</span>
            <span>{rupees(r.rate)}</span>
            {i < rows && (
              <i className="dm-tick">
                <SymbolIcon name="check" size={14} />
              </i>
            )}
          </div>
        ))}
        {rows > 0 && !done && <div className="dm-scanline" />}
      </div>
      <div className="dm-side">
        <div className="dm-actions">
          <button type="button" className="dm-btn" onClick={read}>
            {rows
              ? t('Read again', 'फिर पढ़ें')
              : t('Read sample bill', 'नमूना बिल पढ़ें')}
          </button>
          <button
            type="button"
            className="dm-btn ghost"
            disabled={!done}
            onClick={() => setPrinted(true)}
          >
            {t('Print labels', 'लेबल छापें')}
          </button>
        </div>
        <p className="dm-note">
          {done
            ? t(
                'All 4 rows read. You check them before saving.',
                '4 पंक्तियाँ पढ़ी गईं। सेव से पहले आप जाँचते हैं।',
              )
            : t(
                'AI reads each row: item, pieces, rate.',
                'AI हर पंक्ति पढ़ता है: आइटम, पीस, भाव।',
              )}
        </p>
        <div className={'dm-labels' + (printed ? ' on' : '')}>
          {SAMPLE_BILL.slice(0, 3).map((r) => (
            <div key={r.sku} className="dm-label">
              <Qr text={labelCode(r.sku, r.rate)} size={58} />
              <div>
                <b>{r.sku}</b>
                <span>{rupees(r.rate)}</span>
              </div>
            </div>
          ))}
        </div>
        {printed && (
          <p className="dm-note ok">
            {t(
              'Real QR codes: scan one with your phone to see what the counter reads.',
              'असली QR: फ़ोन से स्कैन कर देखें काउंटर क्या पढ़ता है।',
            )}
          </p>
        )}
      </div>
    </div>
  );
}

export function OneSave({ t }: { t: T }) {
  const [saved, setSaved] = useState(false);
  const pieces = SAMPLE_BILL.reduce((n, r) => n + r.pieces, 0);
  const stats = [
    {
      label: t('Items listed', 'आइटम लिस्ट'),
      value: SAMPLE_BILL.length,
      icon: 'seller' as const,
    },
    {
      label: t('SKUs made', 'SKU बने'),
      value: SAMPLE_BILL.length,
      icon: 'pricing' as const,
    },
    {
      label: t('Pieces on rack A12', 'रैक A12 पर पीस'),
      value: pieces,
      icon: 'orders' as const,
    },
    {
      label: t('Labels queued', 'लेबल कतार में'),
      value: pieces,
      icon: 'printer' as const,
    },
  ];
  return (
    <div className="dm-onesave">
      <button
        type="button"
        className={'dm-save' + (saved ? ' done' : '')}
        onClick={() => setSaved((s) => !s)}
        aria-pressed={saved}
      >
        <SymbolIcon name={saved ? 'check' : 'movein'} size={26} />
        {saved
          ? t('Saved', 'सेव हुआ')
          : t('Save checked purchase', 'जाँची खरीद सेव करें')}
      </button>
      <div className="dm-stats">
        {stats.map((s, i) => (
          <div
            key={s.label}
            className="dm-stat"
            style={{ transitionDelay: saved ? i * 90 + 'ms' : '0ms' }}
          >
            <SymbolIcon name={s.icon} size={22} />
            <b>
              <CountUp value={saved ? s.value : 0} />
            </b>
            <span>{s.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

type Line = {
  sku: string;
  name: string;
  rate: number;
  place: string;
  pieces: number;
};

export function ScanCounter({ t }: { t: T }) {
  const queue: Line[] = [
    {
      sku: 'KN-2041',
      name: t('Kundan necklace set', 'कुंदन नेकलेस सेट'),
      rate: 36000,
      place: 'A12',
      pieces: 11,
    },
    {
      sku: 'JH-1180',
      name: t('Pearl jhumka', 'मोती झुमका'),
      rate: 8500,
      place: 'A12',
      pieces: 23,
    },
    {
      sku: 'NP-0099',
      name: t('Nose pin (not stocked yet)', 'नथ (स्टॉक दर्ज नहीं)'),
      rate: 1800,
      place: '',
      pieces: -1,
    },
  ];
  const [n, setN] = useState(0);
  const [flash, setFlash] = useState(-1);
  const lines = queue.slice(0, n);
  const total = lines.reduce((s, l) => s + l.rate, 0);
  const scan = () => {
    if (n >= queue.length) {
      setN(0);
      return;
    }
    setFlash(n);
    setN(n + 1);
  };
  return (
    <div className="dm-stage-grid">
      <div className="dm-pos">
        <div className="dm-pos-head">
          <b>{t('Counter 1 · Cash bill', 'काउंटर 1 · कैश बिल')}</b>
          <span className="dm-live">● {t('Offline-ready', 'ऑफ़लाइन तैयार')}</span>
        </div>
        {lines.length === 0 && (
          <p className="dm-empty">
            {t(
              'Scan a sticker to start the bill.',
              'बिल शुरू करने को स्टिकर स्कैन करें।',
            )}
          </p>
        )}
        {lines.map((l, i) => (
          <div
            key={l.sku}
            className={'dm-pos-line' + (i === flash ? ' flash' : '')}
          >
            <div>
              <b>{l.name}</b>
              <small>
                {l.place || t('No rack yet', 'अभी रैक नहीं')} ·{' '}
                {l.pieces < 0 ? (
                  <em className="dm-short">{t('0 · short 1', '0 · 1 कम')}</em>
                ) : (
                  t(`${l.pieces} left`, `${l.pieces} बचे`)
                )}
              </small>
            </div>
            <span>{rupees(l.rate)}</span>
          </div>
        ))}
        <div className="dm-pos-total">
          <span>{t('Total', 'कुल')}</span>
          <b>
            <CountUp value={total} format={rupees} />
          </b>
        </div>
      </div>
      <div className="dm-side">
        <button type="button" className="dm-scan" onClick={scan}>
          <SymbolIcon name="scanner" size={30} />
          {n >= queue.length
            ? t('New bill', 'नया बिल')
            : t('Scan next sticker', 'अगला स्टिकर स्कैन करें')}
        </button>
        <p className="dm-note">
          {n === queue.length
            ? t(
                'The nose pin had no stock entered, yet the bill still saves. The count shows short until the owner settles it.',
                'नथ का स्टॉक दर्ज नहीं था, फिर भी बिल सेव होता है। मालिक के हिसाब करने तक कमी दिखती है।',
              )
            : t(
                'Each scan adds the line with its rack and stock left.',
                'हर स्कैन लाइन जोड़ता है, रैक और बचे स्टॉक के साथ।',
              )}
        </p>
      </div>
    </div>
  );
}

export function OwnerSettles({ t }: { t: T }) {
  const [role, setRole] = useState<'staff' | 'owner'>('staff');
  const [short, setShort] = useState(3);
  const [rack, setRack] = useState(10);
  const [msg, setMsg] = useState('');
  const settle = () => {
    if (role === 'staff') {
      setMsg(
        t(
          'Only the shop owner can settle a shortfall.',
          'कमी का हिसाब सिर्फ़ दुकान मालिक कर सकते हैं।',
        ),
      );
      return;
    }
    setRack((r) => r - short);
    setShort(0);
    setMsg(
      t(
        'Settled. Sale, stock entry and settlement are all in Movements.',
        'हिसाब हुआ। बिक्री, एंट्री और हिसाब सब मूवमेंट में।',
      ),
    );
  };
  return (
    <div className="dm-settle">
      <div
        className="dm-seg"
        role="group"
        aria-label={t('Signed in as', 'लॉगिन')}
      >
        {(['staff', 'owner'] as const).map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={role === r}
            onClick={() => {
              setRole(r);
              setMsg('');
            }}
          >
            {r === 'staff' ? t('Staff', 'स्टाफ') : t('Owner', 'मालिक')}
          </button>
        ))}
      </div>
      <div className="dm-racks">
        <div className="dm-rack">
          <span>{t('No rack yet', 'अभी रैक नहीं')}</span>
          <b className={short ? 'warn' : 'okc'}>
            {short ? t(`0 · short ${short}`, `0 · ${short} कम`) : '0'}
          </b>
        </div>
        <div className="dm-arrow" aria-hidden="true">
          ←
        </div>
        <div className="dm-rack">
          <span>{t('Rack A12 (stock arrived)', 'रैक A12 (माल आया)')}</span>
          <b>
            <CountUp value={rack} />
          </b>
        </div>
      </div>
      <button
        type="button"
        className="dm-btn"
        onClick={settle}
        disabled={!short}
      >
        {t('Settle shortfall', 'कमी बराबर करें')}
      </button>
      {!short && (
        <button
          type="button"
          className="dm-link"
          onClick={() => {
            setShort(3);
            setRack(10);
            setMsg('');
          }}
        >
          {t('Reset', 'फिर से')}
        </button>
      )}
      {msg && (
        <p className={'dm-note ' + (short ? 'warnc' : 'ok')} role="status">
          {msg}
        </p>
      )}
    </div>
  );
}

export function ScanToList({ t }: { t: T }) {
  const [typed, setTyped] = useState('8901234567890');
  const [codes, setCodes] = useState<string[]>([]);
  const [found, setFound] = useState(false);
  const add = () => {
    const c = typed.trim().toUpperCase();
    if (c && !codes.includes(c)) setCodes([...codes, c]);
    setTyped('');
    setFound(false);
  };
  return (
    <div className="dm-stage-grid">
      <div className="dm-card">
        <b>{t('Pearl jhumka · JH-1180', 'मोती झुमका · JH-1180')}</b>
        <label className="dm-field">
          {t('Existing barcode / QR codes', 'पुराने बारकोड / QR कोड')}
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
            placeholder={t('Scan the old sticker', 'पुराना स्टिकर स्कैन करें')}
          />
        </label>
        <div className="dm-chips">
          {codes.map((c) => (
            <span key={c} className="dm-chip">
              {c}
            </span>
          ))}
        </div>
        <button
          type="button"
          className="dm-btn"
          onClick={add}
          disabled={!typed.trim()}
        >
          {t('Add code (or press Enter)', 'कोड जोड़ें (या Enter)')}
        </button>
      </div>
      <div className="dm-side">
        <button
          type="button"
          className="dm-scan"
          disabled={!codes.length}
          onClick={() => setFound(true)}
        >
          <SymbolIcon name="scanner" size={30} />
          {t('Scan it at the counter', 'काउंटर पर स्कैन करें')}
        </button>
        <p className={'dm-note' + (found ? ' ok' : '')} role="status">
          {found
            ? t(
                'Found: Pearl jhumka, ₹8,500. Your old sticker now bills.',
                'मिला: मोती झुमका, ₹8,500। पुराना स्टिकर अब बिल करता है।',
              )
            : t(
                'A scanner types the code and presses Enter. Enter adds the code here.',
                'स्कैनर कोड लिखकर Enter दबाता है। Enter यहाँ कोड जोड़ता है।',
              )}
        </p>
      </div>
    </div>
  );
}

export function ReceiptPaper({ t }: { t: T }) {
  const sizes = ['58 mm', '80 mm', 'A4'] as const;
  const [size, setSize] = useState<(typeof sizes)[number]>('58 mm');
  return (
    <div className="dm-receipt-wrap">
      <div className="dm-seg" role="group" aria-label={t('Paper', 'पेपर')}>
        {sizes.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={size === s}
            onClick={() => setSize(s)}
          >
            {s}
          </button>
        ))}
      </div>
      <div className={'dm-receipt size-' + size.replace(/\s/g, '')}>
        <header>
          <b>Sample Jewellers</b>
          <span>Shop 12, Main Market, Delhi</span>
          <span>+91 98xxx xxxxx</span>
          <span>GSTIN 07ABCDE1234F1Z5 ({t('sample', 'नमूना')})</span>
          <em>{t('TAX INVOICE', 'टैक्स इनवॉइस')}</em>
        </header>
        <div className="dm-r-line">
          <span>{t('Kundan necklace set', 'कुंदन नेकलेस सेट')}</span>
          <span>₹36,000</span>
        </div>
        <div className="dm-r-line">
          <span>{t('Pearl jhumka', 'मोती झुमका')}</span>
          <span>₹8,500</span>
        </div>
        <div className="dm-r-line total">
          <span>{t('Total', 'कुल')}</span>
          <span>₹44,500</span>
        </div>
      </div>
    </div>
  );
}

export function WhatsAppSend({ t }: { t: T }) {
  const [step, setStep] = useState(0);
  const timer = useRef<number[]>([]);
  useEffect(() => () => timer.current.forEach(clearTimeout), []);
  const send = () => {
    timer.current.forEach(clearTimeout);
    setStep(1);
    timer.current = [
      window.setTimeout(() => setStep(2), 700),
      window.setTimeout(() => setStep(3), 1700),
    ];
  };
  return (
    <div className="dm-stage-grid">
      <div className="dm-side">
        <button type="button" className="dm-wa-btn" onClick={send}>
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M20 11.5a8 8 0 0 1-11.8 7L4 20l1.5-4.1A8 8 0 1 1 20 11.5Z" />
          </svg>
          {t('Send bill on WhatsApp', 'WhatsApp पर बिल भेजें')}
        </button>
        <p className="dm-note">
          {t(
            'From your own number, using your approved bill message. Replies land in one shared inbox.',
            'आपके अपने नंबर से, मंज़ूर बिल संदेश के साथ। जवाब एक साझा इनबॉक्स में।',
          )}
        </p>
        <small className="dm-fine">
          {t(
            'Add-on with ERP or Jewellery Suite. Meta charges your WhatsApp account per message.',
            'ERP या ज्वेलरी सुइट के साथ ऐड-ऑन। Meta आपके WhatsApp खाते से प्रति संदेश शुल्क लेता है।',
          )}
        </small>
      </div>
      <div className="nv-phone dm-phone">
        <div className="nv-phone-top">
          <span className="nv-avatar">P</span>
          <b>{t('Priya (customer)', 'प्रिया (ग्राहक)')}</b>
        </div>
        {step >= 1 && (
          <div className="nv-bubble out dm-pop">
            {t(
              'Hi Priya, your bill A-1023 from Sample Jewellers is ₹44,500. Thank you!',
              'नमस्ते प्रिया, सैंपल ज्वेलर्स से आपका बिल A-1023 ₹44,500 है। धन्यवाद!',
            )}
          </div>
        )}
        {step >= 2 && (
          <small className="dm-sent dm-pop">
            ✓ {t('Sent from your number', 'आपके नंबर से भेजा')}
          </small>
        )}
        {step >= 3 && (
          <div className="nv-bubble in dm-pop">
            {t(
              'Received, thank you! Is the jhumka in gold too?',
              'मिल गया, धन्यवाद! झुमका गोल्ड में भी है?',
            )}
          </div>
        )}
        {step === 0 && (
          <p className="dm-phone-empty">{t('Press send →', 'भेजें दबाएँ →')}</p>
        )}
      </div>
    </div>
  );
}

export function TwoWebsites({ t }: { t: T }) {
  const [site, setSite] = useState<'retail' | 'trade'>('retail');
  const [dealer, setDealer] = useState(0);
  return (
    <div className="dm-sites">
      <div className="dm-seg" role="group" aria-label={t('Website', 'वेबसाइट')}>
        <button
          type="button"
          aria-pressed={site === 'retail'}
          onClick={() => setSite('retail')}
        >
          {t('Retail store', 'रिटेल स्टोर')}
        </button>
        <button
          type="button"
          aria-pressed={site === 'trade'}
          onClick={() => setSite('trade')}
        >
          {t('Dealer catalogue', 'डीलर कैटलॉग')}
        </button>
      </div>
      <div className="dm-browser">
        <div className="dm-browser-bar">
          <i />
          <i />
          <i />
          <span>{site === 'retail' ? 'yourshop.in' : 'yourshop.in/trade'}</span>
        </div>
        {site === 'retail' ? (
          <div className="dm-shop">
            {[
              [
                'jewels-hero',
                t('Kundan necklace set', 'कुंदन नेकलेस सेट'),
                '₹36,000',
              ],
              ['card-karigar', t('Pearl jhumka', 'मोती झुमका'), '₹8,500'],
              ['card-wholesale', t('Bangle set', 'कंगन सेट'), '₹12,000'],
            ].map(([img, name, p]) => (
              <div key={name} className="dm-product">
                <Image
                  src={'/media/' + img + '.jpg'}
                  width={220}
                  height={150}
                  alt=""
                />
                <b>{name}</b>
                <span>{p}</span>
                <button type="button" className="dm-btn small">
                  {t('Add to bag', 'बैग में डालें')}
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="dm-trade">
            {[
              t('Dealer applies', 'डीलर आवेदन करता है'),
              t('You approve', 'आप मंज़ूरी देते हैं'),
              t('Dealer asks for a quote', 'डीलर भाव माँगता है'),
            ].map((s, i) => (
              <button
                key={s}
                type="button"
                className={'dm-trade-step' + (i <= dealer ? ' on' : '')}
                onClick={() => setDealer(i)}
              >
                <span>{i + 1}</span>
                {s}
              </button>
            ))}
          </div>
        )}
      </div>
      <small className="dm-fine">
        {t(
          'Website plan: ₹3,000/month + ₹15,000 one-time setup. Both sites use your Newvora stock.',
          'वेबसाइट प्लान: ₹3,000/माह + ₹15,000 एक बार सेटअप। दोनों साइट आपके Newvora स्टॉक से।',
        )}
      </small>
    </div>
  );
}

export function DiscountGuard({ t }: { t: T }) {
  const [flagged, setFlagged] = useState(false);
  const rows = [
    { who: 'Aman', bills: 42, off: 2.1, high: 0, voids: 0, returns: 1 },
    { who: 'Sonu', bills: 37, off: 6.8, high: 4, voids: 2, returns: 0 },
    { who: 'Neha', bills: 51, off: 1.4, high: 0, voids: 0, returns: 0 },
  ];
  const shown = flagged ? rows.filter((r) => r.high || r.voids) : rows;
  return (
    <div className="dm-guard">
      <label className="dm-toggle">
        <input
          type="checkbox"
          checked={flagged}
          onChange={(e) => setFlagged(e.target.checked)}
        />
        {t('Show only staff to review', 'सिर्फ़ देखने लायक स्टाफ')}
      </label>
      <div className="dm-guard-table" role="table">
        <div role="row" className="head">
          <span>{t('Staff', 'स्टाफ')}</span>
          <span>{t('Bills', 'बिल')}</span>
          <span>{t('Avg. discount', 'औसत छूट')}</span>
          <span>{t('10%+ discounts', '10%+ छूट')}</span>
          <span>{t('Voids', 'रद्द')}</span>
          <span>{t('Returns', 'वापसी')}</span>
        </div>
        {shown.map((r) => (
          <div
            role="row"
            key={r.who}
            className={r.high || r.voids ? 'flag' : ''}
          >
            <span>{r.who}</span>
            <span>{r.bills}</span>
            <span>{r.off}%</span>
            <span>{r.high ? '⚑ ' + r.high : '0'}</span>
            <span>{r.voids}</span>
            <span>{r.returns}</span>
          </div>
        ))}
      </div>
      <p className="dm-note">
        {t(
          'Discounts of 10% or more, voids and returns are counted per staff member, so the owner sees them in one report.',
          '10% या ज़्यादा छूट, रद्द और वापसी हर स्टाफ के हिसाब से गिनी जाती हैं, ताकि मालिक एक रिपोर्ट में देखे।',
        )}
      </p>
    </div>
  );
}

/* ---------------- Page ---------------- */

export function DemoPage({ locale }: { locale: string }) {
  const hi = locale === 'hi';
  const t: T = (en, h) => (hi ? h : en);
  const prefix = hi ? '/hi' : '/en';
  const trial =
    '/auth/login?' +
    new URLSearchParams({ signup: '1', returnTo: hi ? '/hi/orgs' : '/orgs' });

  const demos = [
    {
      id: 'bill',
      icon: 'movein',
      title: t('Bill photo → labels', 'बिल फ़ोटो → लेबल'),
      tag: 'AI',
      body: <BillToLabels t={t} />,
    },
    {
      id: 'save',
      icon: 'check',
      title: t('One save lists all', 'एक सेव, पूरी लिस्टिंग'),
      tag: t('NEW', 'नया'),
      body: <OneSave t={t} />,
    },
    {
      id: 'scan',
      icon: 'scanner',
      title: t('Scan to bill', 'स्कैन से बिल'),
      tag: '',
      body: <ScanCounter t={t} />,
    },
    {
      id: 'settle',
      icon: 'grants',
      title: t('Owner settles stock', 'मालिक का हिसाब'),
      tag: t('NEW', 'नया'),
      body: <OwnerSettles t={t} />,
    },
    {
      id: 'list',
      icon: 'pricing',
      title: t('List by old sticker', 'पुराने स्टिकर से लिस्ट'),
      tag: t('NEW', 'नया'),
      body: <ScanToList t={t} />,
    },
    {
      id: 'paper',
      icon: 'printer',
      title: t('Receipt that fits', 'सही साइज़ रसीद'),
      tag: '',
      body: <ReceiptPaper t={t} />,
    },
    {
      id: 'whatsapp',
      icon: 'next',
      title: t('WhatsApp bills', 'WhatsApp बिल'),
      tag: t('ADD-ON', 'ऐड-ऑन'),
      body: <WhatsAppSend t={t} />,
    },
    {
      id: 'sites',
      icon: 'cart',
      title: t('Two websites', 'दो वेबसाइट'),
      tag: '',
      body: <TwoWebsites t={t} />,
    },
    {
      id: 'guard',
      icon: 'khata',
      title: t('Discount guard', 'छूट निगरानी'),
      tag: '',
      body: <DiscountGuard t={t} />,
    },
  ] as const;
  const [active, setActive] = useState(0);
  const current = demos[active] ?? demos[0];
  // Menu links name a tool as #bill, #scan …: open it and bring the lab into view.
  useEffect(() => {
    const open = () => {
      const id = window.location.hash.slice(1);
      const i = demos.findIndex((d) => d.id === id);
      if (i < 0) return;
      setActive(i);
      document.getElementById('try')?.scrollIntoView({ block: 'start' });
    };
    open();
    addEventListener('hashchange', open);
    return () => removeEventListener('hashchange', open);
    // demos is rebuilt each render; its ids never change.
  }, []);

  const [roiIn, setRoiIn] = useState({
    weeklyPurchaseBills: 6,
    dailyCounterBills: 20,
    dailyCounterSalesInr: 40000,
  });
  const roi = computeTraderRoi(roiIn);

  const tiles: Array<[string, ReactNode]> = [
    [
      t('QR label', 'QR लेबल'),
      <Qr key="q" text={labelCode('KN-2041', 36000)} size={44} />,
    ],
    [
      t('0 · short 1', '0 · 1 कम'),
      <span key="s" className="dm-tile-badge warn">
        !
      </span>,
    ],
    [
      t('Bill sent', 'बिल भेजा'),
      <span key="w" className="dm-tile-badge wa">
        ✓
      </span>,
    ],
    [
      t('Rack A12 · 48', 'रैक A12 · 48'),
      <SymbolIcon key="r" name="orders" size={26} />,
    ],
    [
      t('GST invoice', 'GST इनवॉइस'),
      <SymbolIcon key="g" name="tax" size={26} />,
    ],
    [
      t('Dealer quote', 'डीलर भाव'),
      <SymbolIcon key="d" name="seller" size={26} />,
    ],
    [
      t('Offline bill', 'ऑफ़लाइन बिल'),
      <SymbolIcon key="o" name="counter" size={26} />,
    ],
    [
      t('Old sticker', 'पुराना स्टिकर'),
      <SymbolIcon key="p" name="scanner" size={26} />,
    ],
  ];

  const works = [
    'TSPL',
    'ZPL',
    t('Any browser printer', 'कोई भी ब्राउज़र प्रिंटर'),
    '58 mm',
    '80 mm',
    'A4',
    'QR',
    'Code 128',
    'EAN-13',
    t('USB barcode scanners', 'USB बारकोड स्कैनर'),
    'WhatsApp Cloud API',
    'Razorpay',
    t('Hindi + English', 'हिंदी + English'),
    t('Works offline', 'ऑफ़लाइन चले'),
  ];

  const compare: Array<[string, boolean, boolean]> = [
    [
      t('Labels printed straight from a bill photo', 'बिल फ़ोटो से सीधे लेबल'),
      true,
      false,
    ],
    [
      t('Rack stock moves the moment you bill', 'बिल करते ही रैक स्टॉक बदले'),
      true,
      false,
    ],
    [
      t(
        'Old supplier stickers scan at the counter',
        'पुराने सप्लायर स्टिकर काउंटर पर स्कैन',
      ),
      true,
      false,
    ],
    [
      t('Only the owner can correct short stock', 'कम स्टॉक सिर्फ़ मालिक सुधारे'),
      true,
      false,
    ],
    [
      t('Bills reach the customer on WhatsApp', 'बिल WhatsApp पर ग्राहक तक'),
      true,
      false,
    ],
    [
      t('Keeps billing when the internet drops', 'इंटरनेट जाने पर भी बिलिंग'),
      true,
      true,
    ],
  ];

  const steps = [
    [
      t('Day 0', 'दिन 0'),
      t('Start the trial. No card.', 'ट्रायल शुरू। कार्ड नहीं।'),
    ],
    [
      t('Day 1', 'दिन 1'),
      t(
        'Setup call, printer aligned, first labels.',
        'सेटअप कॉल, प्रिंटर सेट, पहले लेबल।',
      ),
    ],
    [
      t('Week 1', 'हफ़्ता 1'),
      t(
        'Counter billing live, stock settling in.',
        'काउंटर बिलिंग चालू, स्टॉक बैठता हुआ।',
      ),
    ],
    [
      t('Day 14', 'दिन 14'),
      t('Pick a plan, or walk away.', 'प्लान चुनें, या छोड़ दें।'),
    ],
    [
      t('Month 2+', 'महीना 2+'),
      t(
        'Add WhatsApp, website, more counters.',
        'WhatsApp, वेबसाइट, और काउंटर जोड़ें।',
      ),
    ],
  ];

  const shops = [
    {
      img: 'card-wholesale',
      title: t('Wholesale trader', 'होलसेल व्यापारी'),
      dream: t(
        'Supplier bill in at 11, every box labelled by lunch, dealers billed by evening.',
        '11 बजे सप्लायर बिल आया, लंच तक हर डिब्बे पर लेबल, शाम तक डीलरों के बिल।',
      ),
      tools: [
        t('AI labels', 'AI लेबल'),
        t('Dealer catalogue', 'डीलर कैटलॉग'),
        t('Packet QR', 'पैकेट QR'),
      ],
      plan: t('Stock & Counter', 'स्टॉक और काउंटर'),
    },
    {
      img: 'card-pos',
      title: t('Retail showroom', 'रिटेल शोरूम'),
      dream: t(
        'A queue on Dhanteras moves at scan speed, and every discount is visible to you.',
        'धनतेरस की भीड़ स्कैन की रफ़्तार से निकले, हर छूट आपको दिखे।',
      ),
      tools: [
        t('Scan billing', 'स्कैन बिलिंग'),
        t('Discount guard', 'छूट निगरानी'),
        t('WhatsApp bills', 'WhatsApp बिल'),
      ],
      plan: t('Jewellery Suite', 'ज्वेलरी सुइट'),
    },
    {
      img: 'card-karigar',
      title: t('Maker & karigar unit', 'मेकर व कारीगर यूनिट'),
      dream: t(
        'Every finished piece tagged once, tracked rack to rack, never lost in a count.',
        'हर तैयार पीस पर एक बार टैग, रैक से रैक ट्रैक, गिनती में कभी न खोए।',
      ),
      tools: [
        t('QR tags', 'QR टैग'),
        t('Rack stock', 'रैक स्टॉक'),
        t('Owner settles', 'मालिक का हिसाब'),
      ],
      plan: t('Stock & Counter', 'स्टॉक और काउंटर'),
    },
    {
      img: 'card-storefront',
      title: t('Online & Instagram seller', 'ऑनलाइन व Instagram विक्रेता'),
      dream: t(
        'Your reels link to a store that knows your real stock, and you see which post sold.',
        'आपकी रील एक ऐसे स्टोर से जुड़े जो असली स्टॉक जानता है, और दिखे कौन-सी पोस्ट बिकी।',
      ),
      tools: [
        t('Retail website', 'रिटेल वेबसाइट'),
        t('Social link pages', 'सोशल लिंक पेज'),
        t('WhatsApp', 'WhatsApp'),
      ],
      plan: t('Website + Sales Counter', 'वेबसाइट + सेल्स काउंटर'),
    },
    {
      img: 'card-labels',
      title: t('Multi-branch brand', 'कई शाखाओं वाला ब्रांड'),
      dream: t(
        'Every branch on one book: one stock, one set of reports, each counter with its own bill series.',
        'हर शाखा एक बही पर: एक स्टॉक, एक रिपोर्ट, हर काउंटर की अपनी बिल सीरीज़।',
      ),
      tools: [
        t('ERP', 'ERP'),
        t('Branches', 'शाखाएँ'),
        t('Staff sales reports', 'स्टाफ बिक्री रिपोर्ट'),
      ],
      plan: t('ERP or Jewellery Suite', 'ERP या ज्वेलरी सुइट'),
    },
  ];
  const [openShop, setOpenShop] = useState(0);

  const waPrice = (
    SETUP_ITEMS.find((i) => i.id === 'whatsapp')?.unitInr ?? 0
  ).toLocaleString('en-IN');

  return (
    <main id="main" className="nv-home dm">
      {/* Hero */}
      <section className="dm-hero">
        <div className="container-shell dm-hero-in">
          <div>
            <p className="nv-kicker">
              {t('Live demo · sample shop', 'लाइव डेमो · नमूना दुकान')}
            </p>
            <h1>
              {t('See it work.', 'चलते हुए देखें।')}{' '}
              <em>{t('Then decide.', 'फिर तय करें।')}</em>
            </h1>
            <p>
              {t(
                'Nine tools, one sample jewellery shop. Click and watch.',
                'नौ टूल, एक नमूना ज्वेलरी दुकान। क्लिक करें और देखें।',
              )}
            </p>
            <div className="nv-actions">
              <a className="nv-primary" href="#try">
                {t('Start the demo', 'डेमो शुरू करें')}
                <Icon name="arrow" size={18} />
              </a>
              <a className="nv-more" href={trial}>
                {t('14-day free trial', '14 दिन मुफ़्त')}
              </a>
            </div>
          </div>
          <div className="dm-tiles">
            <Drift className="dm-row">
              {tiles.slice(0, 4).map(([label, art]) => (
                <span key={label} className="dm-tile">
                  {art}
                  <b>{label}</b>
                </span>
              ))}
            </Drift>
            <Drift className="dm-row" reverse>
              {tiles.slice(4).map(([label, art]) => (
                <span key={label} className="dm-tile">
                  {art}
                  <b>{label}</b>
                </span>
              ))}
            </Drift>
            <Drift className="dm-row">
              {[...tiles.slice(2, 6)].map(([label, art]) => (
                <span key={label} className="dm-tile">
                  {art}
                  <b>{label}</b>
                </span>
              ))}
            </Drift>
          </div>
        </div>
      </section>

      {/* Works with */}
      <section
        className="dm-works"
        aria-label={t('Works with', 'इनके साथ चलता है')}
      >
        <p>
          {t('Works with what you already have', 'जो आपके पास है, उसी के साथ')}
        </p>
        <Drift className="dm-marquee">
          {works.map((w) => (
            <span key={w}>{w}</span>
          ))}
        </Drift>
      </section>

      {/* Try it */}
      <section id="try" className="dm-try">
        <div className="container-shell nv-section">
          <p className="nv-kicker">{t('Try every tool', 'हर टूल आज़माएँ')}</p>
          <h2>{t('Pick a tool. Press the button.', 'टूल चुनें। बटन दबाएँ।')}</h2>
          <div className="dm-lab">
            <nav className="dm-tabs" aria-label={t('Demos', 'डेमो')}>
              {demos.map((d, i) => (
                <button
                  key={d.id}
                  type="button"
                  aria-pressed={i === active}
                  onClick={() => setActive(i)}
                >
                  <SymbolIcon name={d.icon} size={20} />
                  <span>{d.title}</span>
                  {d.tag && <em>{d.tag}</em>}
                </button>
              ))}
            </nav>
            <div className="dm-stage" key={current.id} aria-live="polite">
              <h3>{current.title}</h3>
              {current.body}
            </div>
          </div>
          <p className="dm-fine center">
            {t(
              'Sample data in your browser only. Nothing is saved or sent.',
              'नमूना डेटा, सिर्फ़ आपके ब्राउज़र में। कुछ सेव या भेजा नहीं जाता।',
            )}
          </p>
        </div>
      </section>

      {/* ROI */}
      <Reveal className="dm-roi">
        {(shown) => (
          <div className="container-shell nv-section">
            <p className="nv-kicker">{t('Your numbers', 'आपके आँकड़े')}</p>
            <h2>
              {t(
                'What it could give back each month',
                'हर महीने यह कितना लौटा सकता है',
              )}
            </h2>
            <div className="dm-roi-grid">
              <div className="dm-sliders">
                {(
                  [
                    [
                      'weeklyPurchaseBills',
                      t('Purchase bills a week', 'हफ़्ते के खरीद बिल'),
                      1,
                      40,
                    ],
                    [
                      'dailyCounterBills',
                      t('Counter bills a day', 'रोज़ के काउंटर बिल'),
                      1,
                      200,
                    ],
                    [
                      'dailyCounterSalesInr',
                      t('Counter sales a day (₹)', 'रोज़ की काउंटर बिक्री (₹)'),
                      5000,
                      300000,
                    ],
                  ] as const
                ).map(([k, label, min, max]) => (
                  <label key={k} className="dm-field">
                    <span>
                      {label}: <b>{roiIn[k].toLocaleString('en-IN')}</b>
                    </span>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={k === 'dailyCounterSalesInr' ? 5000 : 1}
                      value={roiIn[k]}
                      onChange={(e) =>
                        setRoiIn({ ...roiIn, [k]: Number(e.target.value) })
                      }
                    />
                  </label>
                ))}
              </div>
              <div className="dm-big">
                <div>
                  <b>
                    <CountUp run={shown} value={roi.hoursSavedPerMonth} />
                  </b>
                  <span>{t('hours saved a month', 'घंटे हर महीने बचें')}</span>
                </div>
                <div>
                  <b>
                    <CountUp
                      run={shown}
                      value={roi.totalMonthlyValueInr}
                      format={rupees}
                    />
                  </b>
                  <span>
                    {t('estimated value a month', 'अनुमानित मूल्य हर महीने')}
                  </span>
                </div>
                <div>
                  <b>
                    <CountUp
                      run={shown}
                      value={roi.paybackMultiple5k}
                      format={(n) => n.toFixed(1) + '×'}
                    />
                  </b>
                  <span>
                    {t(
                      'the ₹5,000 Sales Counter price',
                      '₹5,000 सेल्स काउंटर के दाम का',
                    )}
                  </span>
                </div>
              </div>
            </div>
            <p className="dm-fine">
              {t(
                'An estimate from your figures: about 35 minutes saved per purchase bill, 2.5 minutes per counter bill, time at ₹300 an hour, and 1.2% of sales protected from leaks.',
                'आपके आँकड़ों से अनुमान: हर खरीद बिल पर लगभग 35 मिनट, हर काउंटर बिल पर 2.5 मिनट, समय ₹300 प्रति घंटा, और बिक्री का 1.2% लीकेज से बचाव।',
              )}
            </p>
          </div>
        )}
      </Reveal>

      {/* Compare */}
      <Reveal className="container-shell nv-section dm-compare">
        {() => (
          <>
            <p className="nv-kicker">{t('Side by side', 'आमने-सामने')}</p>
            <h2>
              {t('Newvora vs paper and Excel', 'Newvora बनाम कागज़ और Excel')}
            </h2>
            <div className="dm-table" role="table">
              <div className="dm-tr head" role="row">
                <span role="columnheader" />
                <span role="columnheader">Newvora</span>
                <span role="columnheader">
                  {t('Paper + Excel', 'कागज़ + Excel')}
                </span>
              </div>
              {compare.map(([row, a, b], i) => (
                <div
                  key={row}
                  className="dm-tr"
                  role="row"
                  style={{ transitionDelay: i * 70 + 'ms' }}
                >
                  <span role="cell">{row}</span>
                  <span
                    role="cell"
                    className={a ? 'yes' : 'no'}
                    aria-label={a ? t('Yes', 'हाँ') : t('No', 'नहीं')}
                  >
                    {a ? '✓' : '✕'}
                  </span>
                  <span
                    role="cell"
                    className={b ? 'yes' : 'no'}
                    aria-label={b ? t('Yes', 'हाँ') : t('No', 'नहीं')}
                  >
                    {b ? '✓' : '✕'}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </Reveal>

      {/* Timeline */}
      <Reveal className="dm-flow">
        {() => (
          <div className="container-shell nv-section">
            <p className="nv-kicker">{t('How you start', 'शुरुआत कैसे')}</p>
            <h2>
              {t('From sign-up to a working shop', 'साइन-अप से चलती दुकान तक')}
            </h2>
            <ol className="dm-steps">
              {steps.map(([when, what], i) => (
                <li key={when} style={{ transitionDelay: i * 120 + 'ms' }}>
                  <b>{when}</b>
                  <span>{what}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </Reveal>

      {/* Shops */}
      <section className="container-shell nv-section dm-shops">
        <p className="nv-kicker">
          {t('Built for your kind of shop', 'आपकी तरह की दुकान के लिए')}
        </p>
        <h2>
          {t('Picture your shop on Newvora', 'अपनी दुकान Newvora पर सोचिए')}
        </h2>
        <div className="dm-accordion">
          {shops.map((s, i) => (
            <article
              key={s.title}
              className={'dm-shop-card' + (i === openShop ? ' open' : '')}
            >
              <button
                type="button"
                aria-expanded={i === openShop}
                onClick={() => setOpenShop(i)}
              >
                <Image
                  src={'/media/' + s.img + '.jpg'}
                  fill
                  sizes="(max-width: 720px) 96vw, 40vw"
                  alt=""
                />
                <span className="dm-shop-title">{s.title}</span>
              </button>
              {i === openShop && (
                <div className="dm-shop-body">
                  <p>{s.dream}</p>
                  <ul>
                    {s.tools.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                  <small>
                    {t('Best fit', 'सबसे सही')}: <b>{s.plan}</b>
                  </small>
                </div>
              )}
            </article>
          ))}
        </div>
      </section>

      {/* CTA + FAQ */}
      <section className="dm-cta">
        <div className="container-shell nv-section">
          <h2>{t('Liked what you saw?', 'जो देखा, अच्छा लगा?')}</h2>
          <p>
            {t(
              'Run it on your own shop for 14 days. No card.',
              '14 दिन अपनी दुकान पर चलाएँ। कार्ड नहीं।',
            )}
          </p>
          <div className="nv-actions">
            <a className="nv-primary" href={trial}>
              {t('Start 14-day free trial', '14 दिन मुफ़्त आज़माएँ')}
              <Icon name="arrow" size={18} />
            </a>
            <a className="nv-more" href={NEWVORA_CONTACT.bookingHref}>
              {t('Book a demo call', 'डेमो कॉल बुक करें')}
            </a>
          </div>
        </div>
      </section>
      <section className="container-shell nv-section dm-faq">
        <h2>{t('Questions', 'सवाल')}</h2>
        {[
          [
            t('Is this demo my real shop?', 'क्या यह डेमो मेरी असली दुकान है?'),
            t(
              'No. It runs on sample data in your browser. Nothing is saved or sent.',
              'नहीं। यह आपके ब्राउज़र में नमूना डेटा पर चलता है। कुछ सेव या भेजा नहीं जाता।',
            ),
          ],
          [
            t('Which tools come in which plan?', 'कौन-सा टूल किस प्लान में?'),
            t(
              'Labels: Label Studio, Sales Counter, Stock & Counter, Jewellery Suite. Counter and discount guard: Sales Counter, Stock & Counter, Jewellery Suite. Rack stock: Stock & Counter, Jewellery Suite. WhatsApp: add-on with ERP or Jewellery Suite. Websites: Website plan.',
              'लेबल: लेबल स्टूडियो, बिक्री काउंटर, स्टॉक और काउंटर, ज्वेलरी सुइट। काउंटर व छूट निगरानी: बिक्री काउंटर, स्टॉक और काउंटर, ज्वेलरी सुइट। रैक स्टॉक: स्टॉक और काउंटर, ज्वेलरी सुइट। WhatsApp: ERP या ज्वेलरी सुइट के साथ ऐड-ऑन। वेबसाइट: वेबसाइट प्लान।',
            ),
          ],
          [
            t('What does WhatsApp cost?', 'WhatsApp का खर्च क्या है?'),
            t(
              `₹${waPrice} one-time setup from Newvora. Meta charges your own WhatsApp account per message.`,
              `Newvora से ₹${waPrice} एक बार सेटअप। Meta आपके WhatsApp खाते से प्रति संदेश शुल्क लेता है।`,
            ),
          ],
          [
            t(
              'Do I need new printers or scanners?',
              'क्या नए प्रिंटर या स्कैनर चाहिए?',
            ),
            t(
              'Usually not. TSPL and ZPL label printers, browser printing and USB scanners all work. We align your printer on the setup call.',
              'अक्सर नहीं। TSPL और ZPL लेबल प्रिंटर, ब्राउज़र प्रिंटिंग और USB स्कैनर चलते हैं। सेटअप कॉल पर प्रिंटर सेट करते हैं।',
            ),
          ],
        ].map(([q, a]) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
        <footer>
          <b>Newvora</b>
          <a href={prefix}>{t('Home', 'होम')}</a>
          <a href={NEWVORA_CONTACT.phoneHref}>{NEWVORA_CONTACT.phoneDisplay}</a>
          <a href={prefix + '/terms'}>{t('Terms', 'शर्तें')}</a>
          <a href={prefix + '/privacy'}>{t('Privacy', 'गोपनीयता')}</a>
        </footer>
      </section>
    </main>
  );
}
