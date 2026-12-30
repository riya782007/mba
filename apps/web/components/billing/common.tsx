import type { BillingView, DocumentRow } from '@mba/billing';
import type { BillInput } from '@mba/contracts';
import { qrSvg } from '@mba/labels';
import { format, parse } from '@mba/money';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

export type T = (key: string) => string;
export type Run = (
  x: Record<string, unknown>,
  onDone?: (
    id: string,
    view: BillingView,
    result: {
      customers?: number;
      suppliers?: number;
      skipped?: number;
      droppedCodes?: number;
      next?: number;
    },
  ) => void,
) => Promise<void>;
export type Line = BillInput['lines'][number];
export const blank = (): BillInput => ({
  counter: 'Main',
  salesperson: '',
  tax: 'inclusive',
  tier: 'retail',
  lines: [],
  discount: 0,
  fixed: 0,
  packing: 0,
  courier: 0,
  adjustment: 0,
  tcs: 0,
});
export function rupees(n: number) {
  return format({ amountMinor: BigInt(n), currency: 'INR' });
}
export function paise(raw: string) {
  try {
    return Number(parse(raw || '0', 'INR').amountMinor);
  } catch {
    return NaN;
  }
}
export function decimal(n: number) {
  if (!Number.isSafeInteger(n)) return '';
  return (
    (n < 0 ? '-' : '') +
    String(Math.floor(Math.abs(n) / 100)) +
    '.' +
    String(Math.abs(n) % 100).padStart(2, '0')
  );
}
export const ref = (d: DocumentRow) => ({ id: d.id, version: d.version });
export const label = (d: DocumentRow) => d.snapshot.buyer?.name;
export function Amount({
  name,
  value,
  set,
  disabled = false,
}: {
  name: string;
  value: number;
  set: (n: number) => void;
  disabled?: boolean;
}) {
  const [raw, display] = useState(value ? decimal(value) : '');
  const current = Object.is(paise(raw), value) ? raw : decimal(value);
  return (
    <label>
      {name}
      <input
        type="text"
        inputMode="decimal"
        disabled={disabled}
        placeholder="0.00"
        value={current}
        onChange={(e) => {
          display(e.target.value);
          set(paise(e.target.value));
        }}
        aria-invalid={!Number.isSafeInteger(value)}
      />
    </label>
  );
}
export function PayQR({
  upi,
  amount,
  name,
}: {
  upi?: string;
  amount: number;
  name: string;
}) {
  if (!upi || !Number.isSafeInteger(amount) || amount <= 0) return null;
  const url =
    'upi://pay?' +
    new URLSearchParams({ pa: upi, pn: name, am: decimal(amount), cu: 'INR' })
      .toString()
      .replaceAll('+', '%20');
  return (
    <figure>
      <img
        width={144}
        height={144}
        alt="UPI QR"
        src={
          'data:image/svg+xml;charset=utf-8,' +
          encodeURIComponent(qrSvg(url).svg)
        }
      />
      <figcaption>
        {upi} · {rupees(amount)}
      </figcaption>
    </figure>
  );
}
export function Customer({
  v,
  value,
  set,
}: {
  v: BillingView;
  value?: string;
  set: (s: string) => void;
}) {
  const t = useTranslations('pos');
  return (
    <label>
      {t('customer')}
      <select
        aria-label={t('customer')}
        id="buyer"
        value={value ?? ''}
        onChange={(e) => set(e.target.value)}
      >
        <option value="">{t('walk')}</option>
        {v.customers.map((c) => (
          <option key={c.id} value={c.id}>
            {c.code ? c.code + ' · ' : ''}
            {c.name}
            {c.phone ? ' · ' + c.phone : ''}
          </option>
        ))}
      </select>
    </label>
  );
}
/** Sets or clears one customer's short code. */
export function CustomerCode({
  customer,
  run,
}: {
  customer: BillingView['customers'][number];
  run: Run;
}) {
  const t = useTranslations('pos');
  const [code, setCode] = useState(customer.code ?? '');
  const valid = /^[A-Za-z0-9-]{0,12}$/.test(code);
  return (
    <form
      className="fields"
      onSubmit={(e) => {
        e.preventDefault();
        void run({ action: 'customerCode', customer: customer.id, code });
      }}
    >
      <label>
        {t('customerCode')}
        <input
          value={code}
          maxLength={12}
          autoCapitalize="characters"
          aria-invalid={!valid}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
      </label>
      <button type="submit" disabled={!valid || code === (customer.code ?? '')}>
        {t('saveCode')}
      </button>
    </form>
  );
}
export function methodOptions(v: BillingView) {
  return v.config.methods.map((m) => <option key={m.name}>{m.name}</option>);
}
export function details(f: FormData) {
  return Object.fromEntries(f.entries());
}
export function PartyFields({
  party,
  identityOnly = false,
}: {
  identityOnly?: boolean;
  party?: BillingView['config']['seller'];
}) {
  const t = useTranslations('pos');
  return (
    <>
      {(['name', 'phone', 'address', 'state', 'gstin'] as const)
        .filter((k) => !identityOnly || (k !== 'gstin' && k !== 'state'))
        .map((k) => (
          <label key={k}>
            {t(k)}
            <input
              name={k}
              maxLength={k === 'phone' ? 15 : 100}
              inputMode={k === 'phone' ? 'tel' : undefined}
              pattern={k === 'phone' ? '[0-9]{7,15}' : undefined}
              required={k === 'name'}
              defaultValue={party?.[k]}
            />
          </label>
        ))}
    </>
  );
}
export function BuyerForm({
  run,
  onDone,
}: {
  run: Run;
  onDone: (id: string) => void;
}) {
  const t = useTranslations('pos');
  return (
    <form
      className="box fields"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          { action: 'customer', ...details(new FormData(e.currentTarget)) },
          onDone,
        );
      }}
    >
      <PartyFields />
      <label>
        {t('customerCode')}
        <input
          name="code"
          maxLength={12}
          pattern="[A-Za-z0-9\-]{0,12}"
          autoCapitalize="characters"
        />
      </label>
      <button className="primary">{t('addCustomer')}</button>
    </form>
  );
}

/** "Rungnna Jewellery & Co" → "RJ": what an estimate can print in place of
 * the shop's name. Joining words and company suffixes are skipped. */
export function initials(name: string) {
  const words = name
    .split(/\s+/)
    .filter(
      (w) =>
        /^\p{L}/u.test(w) &&
        !/^(and|co\.?|company|pvt\.?|ltd\.?|private|limited)$/i.test(w),
    );
  return (
    words
      .slice(0, 3)
      .map((w) => [...w][0])
      .join('') || name
  ).toUpperCase();
}
