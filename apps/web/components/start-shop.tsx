'use client';

import { startShop } from '@mba/contracts';
import { useLocale } from 'next-intl';
import { type FormEvent, useState } from 'react';

import { playSfx } from '../lib/sfx';
import { accountRequest, AccountRequestError } from './account/client';

const KINDS = [
  { id: 'retailer', en: 'Retailer', hi: 'रिटेलर' },
  { id: 'wholesaler', en: 'Wholesaler', hi: 'होलसेलर' },
  { id: 'manufacturer', en: 'Manufacturer', hi: 'मैन्युफैक्चरर' },
  { id: 'other', en: 'Other', hi: 'अन्य' },
] as const;

// One sign-up = one shop. Four questions, then straight into a 14-day free trial.
export function StartShop({ onReady }: { onReady: () => void }) {
  const locale = useLocale();
  const bi = (en: string, hi: string) => (locale === 'hi' ? hi : en);
  const [kind, setKind] = useState<(typeof KINDS)[number]['id']>('retailer');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = startShop.safeParse({
      name: form.get('name'),
      kind,
      city: form.get('city'),
      phone: form.get('phone'),
    });
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      setError(
        field === 'phone'
          ? bi('Enter a 10-digit mobile number.', '10 अंकों का मोबाइल नंबर डालें।')
          : field === 'name'
            ? bi('Enter your shop name.', 'दुकान का नाम डालें।')
            : bi('Enter your city.', 'शहर का नाम डालें।'),
      );
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await accountRequest('/api/me/shop', 'POST', parsed.data);
      playSfx('success');
      onReady();
    } catch (e) {
      setBusy(false);
      setError(
        e instanceof AccountRequestError && e.status === 400
          ? bi('Please check the details.', 'कृपया जानकारी जाँचें।')
          : bi(
              'Could not create your shop. Please try again.',
              'दुकान नहीं बन पाई। कृपया दोबारा कोशिश करें।',
            ),
      );
    }
  }

  return (
    <section className="startShop" aria-labelledby="start-shop-title">
      <p className="traderEyebrow">
        {bi('Step 1 of 1 · 30 seconds', 'बस एक कदम · 30 सेकंड')}
      </p>
      <h2 id="start-shop-title">{bi('Set up your shop', 'अपनी दुकान सेट करें')}</h2>
      <p className="startShopLead">
        {bi(
          '14 days free: AI labels, billing and stock all unlocked. No card needed.',
          '14 दिन फ्री: AI लेबल, बिलिंग और स्टॉक सब चालू। कोई कार्ड नहीं चाहिए।',
        )}
      </p>
      <form onSubmit={(e) => void submit(e)} noValidate>
        <label>
          <span>{bi('Shop name', 'दुकान का नाम')}</span>
          <input
            name="name"
            required
            maxLength={80}
            autoComplete="organization"
            placeholder={bi('e.g. Sharma Jewellers', 'जैसे शर्मा ज्वैलर्स')}
          />
        </label>
        <fieldset>
          <legend>{bi('You are a', 'आप हैं')}</legend>
          <div className="startShopKinds" role="radiogroup">
            {KINDS.map((k) => (
              <button
                key={k.id}
                type="button"
                role="radio"
                aria-checked={kind === k.id}
                className={kind === k.id ? 'chip chipOn' : 'chip'}
                onClick={() => {
                  setKind(k.id);
                  playSfx('tap');
                }}
              >
                {bi(k.en, k.hi)}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="startShopRow">
          <label>
            <span>{bi('City', 'शहर')}</span>
            <input
              name="city"
              required
              maxLength={60}
              defaultValue="New Delhi"
              autoComplete="address-level2"
            />
          </label>
          <label>
            <span>{bi('Mobile', 'मोबाइल')}</span>
            <input
              name="phone"
              required
              inputMode="numeric"
              autoComplete="tel-national"
              placeholder="98XXXXXXXX"
              maxLength={20}
            />
          </label>
        </div>
        {error && (
          <p role="alert" className="startShopError">
            {error}
          </p>
        )}
        <button className="action-primary" type="submit" disabled={busy}>
          {busy
            ? bi('Setting up…', 'सेट हो रहा है…')
            : bi('Start free trial', 'फ्री ट्रायल शुरू करें')}
        </button>
      </form>
    </section>
  );
}
