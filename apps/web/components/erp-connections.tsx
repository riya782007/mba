'use client';

import { useEffect, useState } from 'react';

// Connections: the shop pastes its own keys for outside services, and the
// ERP tests them straight away. Keys are never shown again after saving;
// the card shows only a masked hint and whether the last test worked.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Provider = 'razorpay' | 'shiprocket' | 'whatsapp';
type Connection = {
  provider: Provider;
  hint: string;
  status: 'saved' | 'ok' | 'failed';
  problem: string | null;
  checkedAt: string | null;
};
type Field = {
  key: string;
  en: string;
  hi: string;
  secret?: boolean;
  /** Left empty, the service's default is used. */
  hint?: string;
};

const errorCode = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : '';

const PROVIDERS: {
  id: Provider;
  name: string;
  forEn: string;
  forHi: string;
  whereEn: string;
  whereHi: string;
  fields: Field[];
}[] = [
  {
    id: 'razorpay',
    name: 'Razorpay',
    forEn: 'Take UPI and card payments online.',
    forHi: 'UPI और कार्ड से ऑनलाइन भुगतान लें।',
    whereEn: 'Razorpay dashboard > Account & Settings > API keys.',
    whereHi: 'Razorpay डैशबोर्ड > Account & Settings > API keys।',
    fields: [
      { key: 'keyId', en: 'Key ID', hi: 'की ID' },
      { key: 'keySecret', en: 'Key secret', hi: 'की सीक्रेट', secret: true },
    ],
  },
  {
    id: 'shiprocket',
    name: 'Shiprocket',
    forEn: 'Book couriers and track parcels.',
    forHi: 'कूरियर बुक करें और पार्सल ट्रैक करें।',
    whereEn: 'Shiprocket > Settings > API > Configure: add an API user.',
    whereHi: 'Shiprocket > Settings > API > Configure: API यूज़र बनाएँ।',
    fields: [
      { key: 'email', en: 'API user email', hi: 'API यूज़र ईमेल' },
      {
        key: 'password',
        en: 'API user password',
        hi: 'API यूज़र पासवर्ड',
        secret: true,
      },
      {
        key: 'pickupLocation',
        en: 'Pickup address name',
        hi: 'पिकअप पते का नाम',
        hint: 'Primary',
      },
    ],
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    forEn: 'Send bills and order updates from your own number.',
    forHi: 'अपने नंबर से बिल और ऑर्डर अपडेट भेजें।',
    whereEn:
      'Meta WhatsApp Manager > Phone numbers, and a system user token. Bills go out with an approved Utility template whose body has four values: customer, shop, bill number and amount.',
    whereHi:
      'Meta WhatsApp Manager > Phone numbers, और सिस्टम यूज़र टोकन। बिल एक मंज़ूर Utility टेम्पलेट से जाते हैं, जिसमें चार मान हों: ग्राहक, दुकान, बिल नंबर और राशि।',
    fields: [
      { key: 'phoneNumberId', en: 'Phone number ID', hi: 'फ़ोन नंबर ID' },
      { key: 'accessToken', en: 'Access token', hi: 'एक्सेस टोकन', secret: true },
      {
        key: 'billTemplate',
        en: 'Bill message template',
        hi: 'बिल मैसेज टेम्पलेट',
        hint: 'bill_ready',
      },
      {
        key: 'language',
        en: 'Template language',
        hi: 'टेम्पलेट की भाषा',
        hint: 'en',
      },
    ],
  },
];

export function ConnectionsCard({ bi, call }: { bi: Bi; call: Call }) {
  const [list, setList] = useState<Connection[]>([]),
    [open, setOpen] = useState<Provider | ''>(''),
    [form, setForm] = useState<Record<string, string>>({}),
    [msg, say] = useState<{ provider: Provider | ''; text: string }>({
      provider: '',
      text: '',
    }),
    [busy, wait] = useState(false);
  const PROBLEM: Record<string, string> = {
    KEYS_REFUSED: bi(
      'The service refused these keys. Check them and save again.',
      'सेवा ने ये की मना कर दीं। जाँचकर फिर सेव करें।',
    ),
    UNREACHABLE: bi(
      'Could not reach the service just now. Try the test again later.',
      'अभी सेवा तक नहीं पहुँच सके। बाद में फिर टेस्ट करें।',
    ),
    INVALID_REQUEST: bi(
      'One of the values does not look right. Check and try again.',
      'कोई मान सही नहीं लगता। जाँचकर फिर कोशिश करें।',
    ),
    STORAGE_UNAVAILABLE: bi(
      'Keys cannot be saved right now. Please contact Newvora.',
      'अभी की सेव नहीं हो सकतीं। Newvora से संपर्क करें।',
    ),
    FORBIDDEN: bi(
      'Only the owner or an admin can do this.',
      'यह केवल मालिक या एडमिन कर सकते हैं।',
    ),
  };
  const load = async () => {
    try {
      setList(
        (
          (await call({ action: 'connections' })) as {
            connections: Connection[];
          }
        ).connections,
      );
    } catch {
      say({
        provider: '',
        text: bi('Could not load connections', 'कनेक्शन नहीं खुले'),
      });
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const act = async (provider: Provider, body: Record<string, unknown>) => {
    wait(true);
    say({ provider, text: '' });
    try {
      const r = (await call(body)) as {
        status?: string;
        problem?: string | null;
      };
      if (r.status === 'ok') {
        say({
          provider,
          text: bi('Connected and tested', 'जुड़ गया और टेस्ट हो गया'),
        });
        setOpen('');
        setForm({});
      } else if (r.status === 'failed')
        say({
          provider,
          text:
            PROBLEM[r.problem ?? ''] ??
            bi('The test did not pass.', 'टेस्ट पास नहीं हुआ।'),
        });
      else {
        say({ provider, text: bi('Removed', 'हटाया') });
      }
      await load();
    } catch (e) {
      say({
        provider,
        text: PROBLEM[errorCode(e)] ?? bi('Could not save', 'सेव नहीं हुआ'),
      });
    } finally {
      wait(false);
    }
  };

  return (
    <section className="nejCard">
      <h3>{bi('Connections', 'कनेक्शन')}</h3>
      <p>
        {bi(
          'Link your own accounts. Paste the keys once and we test them straight away. Saved keys are never shown again.',
          'अपने खाते जोड़ें। की एक बार डालें, हम तुरंत टेस्ट करते हैं। सेव की गई की फिर कभी नहीं दिखतीं।',
        )}
      </p>
      {PROVIDERS.map((p) => {
        const c = list.find((x) => x.provider === p.id);
        const state = !c
          ? bi('Not connected', 'नहीं जुड़ा')
          : c.status === 'ok'
            ? bi('Connected', 'जुड़ा है')
            : c.status === 'failed'
              ? bi('Not working', 'काम नहीं कर रहा')
              : bi('Saved, not tested', 'सेव, टेस्ट नहीं');
        return (
          <div className="erpRow" key={p.id} role="group" aria-label={p.name}>
            <span className="erpConnInfo">
              <b>{p.name}</b> {bi(p.forEn, p.forHi)}
              <br />
              <small>
                {state}
                {c && ` · ${c.hint}`}
                {c?.status === 'failed' &&
                  c.problem &&
                  ` · ${PROBLEM[c.problem] ?? ''}`}
              </small>
            </span>
            {c && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void act(p.id, { action: 'connectionTest', provider: p.id })
                }
              >
                {bi('Test again', 'फिर टेस्ट करें')}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setOpen(open === p.id ? '' : p.id);
                setForm({});
              }}
            >
              {c ? bi('Change keys', 'की बदलें') : bi('Connect', 'जोड़ें')}
            </button>
            {c && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(bi(`Remove ${p.name}?`, `${p.name} हटाएँ?`))
                  )
                    void act(p.id, {
                      action: 'connectionRemove',
                      provider: p.id,
                    });
                }}
              >
                {bi('Remove', 'हटाएँ')}
              </button>
            )}
            {open === p.id && (
              <form
                aria-label={bi(`${p.name} keys`, `${p.name} की`)}
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(p.id, {
                    action: 'connectionSave',
                    credentials: {
                      provider: p.id,
                      ...Object.fromEntries(
                        Object.entries(form)
                          .map(([k, v]) => [k, v.trim()])
                          .filter(([, v]) => v),
                      ),
                    },
                  });
                }}
              >
                <small>{bi(p.whereEn, p.whereHi)}</small>
                {p.fields.map((f) => (
                  <label key={f.key}>
                    {bi(f.en, f.hi)}
                    <input
                      type={f.secret ? 'password' : 'text'}
                      autoComplete="off"
                      required={!f.hint}
                      placeholder={f.hint}
                      value={form[f.key] ?? ''}
                      onChange={(e) =>
                        setForm({ ...form, [f.key]: e.target.value })
                      }
                    />
                  </label>
                ))}
                <button className="primary" disabled={busy}>
                  {bi('Save and test', 'सेव और टेस्ट करें')}
                </button>
              </form>
            )}
            {msg.provider === p.id && msg.text && (
              <p role="status">{msg.text}</p>
            )}
          </div>
        );
      })}
      {!msg.provider && msg.text && <p role="status">{msg.text}</p>}
    </section>
  );
}
