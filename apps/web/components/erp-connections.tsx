'use client';

import { useEffect, useRef, useState } from 'react';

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

/** Meta's WhatsApp sign-up, when Newvora's Meta app is set up. */
type Signup = {
  appId: string;
  configId: string;
  version: string;
  solutionId: string | null;
};
type Facebook = {
  init: (o: Record<string, unknown>) => void;
  login: (
    done: (r: { authResponse?: { code?: string } | null }) => void,
    o: Record<string, unknown>,
  ) => void;
};
declare global {
  interface Window {
    FB?: Facebook;
    fbAsyncInit?: () => void;
  }
}

// https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation
function loadFacebook(s: Signup): Promise<Facebook> {
  if (window.FB) return Promise.resolve(window.FB);
  return new Promise((resolve, reject) => {
    window.fbAsyncInit = () => {
      const fb = window.FB;
      if (!fb) return reject(new Error('FACEBOOK_UNAVAILABLE'));
      fb.init({
        appId: s.appId,
        autoLogAppEvents: false,
        xfbml: false,
        version: s.version,
      });
      resolve(fb);
    };
    const el = document.createElement('script');
    el.src = 'https://connect.facebook.net/en_US/sdk.js';
    el.async = true;
    el.crossOrigin = 'anonymous';
    el.onerror = () => reject(new Error('FACEBOOK_UNAVAILABLE'));
    document.body.appendChild(el);
  });
}

/** The account and number the owner picked, from Facebook's sign-up window. */
function signupIds(event: MessageEvent) {
  if (!/^https:\/\/([a-z0-9-]+\.)*facebook\.com$/.test(event.origin))
    return null;
  let data: unknown = event.data;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  const d = data as {
    type?: unknown;
    event?: unknown;
    data?: { phone_number_id?: unknown; waba_id?: unknown };
  } | null;
  if (d?.type !== 'WA_EMBEDDED_SIGNUP') return null;
  if (typeof d.event !== 'string' || !d.event.startsWith('FINISH'))
    return { cancelled: true as const };
  const phone = d.data?.phone_number_id,
    waba = d.data?.waba_id;
  return typeof phone === 'string' && typeof waba === 'string'
    ? { phoneNumberId: phone, wabaId: waba }
    : null;
}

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
    [busy, wait] = useState(false),
    [signup, setSignup] = useState<Signup | null>(null),
    [facebook, setFacebook] = useState<Facebook | null>(null),
    picked = useRef<{ phoneNumberId: string; wabaId: string } | null>(null);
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
    SIGNUP_EXPIRED: bi(
      'Facebook sign-up took too long to finish. Please connect again.',
      'Facebook साइन-अप पूरा होने में देर हुई। फिर से जोड़ें।',
    ),
    WHATSAPP_NUMBER_IN_USE: bi(
      'This number is already linked to another shop. Contact Newvora before transferring it.',
      'यह नंबर दूसरी दुकान से जुड़ा है। इसे बदलने के लिए Newvora से संपर्क करें।',
    ),
    WHATSAPP_NUMBER_MISMATCH: bi(
      'We could not verify this number in the selected WhatsApp Business account. Check the account and number.',
      'चुने गए WhatsApp Business खाते में इस नंबर की पुष्टि नहीं हुई। खाता और नंबर जाँचें।',
    ),
    SIGNUP_INCOMPLETE: bi(
      'Meta could not finish linking this number. Check account permissions and reconnect.',
      'Meta से नंबर नहीं जुड़ सका। खाते की अनुमतियाँ जाँचें और फिर से जोड़ें।',
    ),
    SIGNUP_CANCELLED: bi(
      'Sign-up was closed before it finished. Nothing was changed.',
      'साइन-अप पूरा होने से पहले बंद हुआ। कुछ नहीं बदला।',
    ),
    FACEBOOK_UNAVAILABLE: bi(
      'Facebook did not open. Check your connection and try again.',
      'Facebook नहीं खुला। इंटरनेट जाँचकर फिर कोशिश करें।',
    ),
    WHATSAPP_SIGNUP_OFF: bi(
      'Connecting with Facebook is not switched on yet. You can paste keys instead.',
      'Facebook से जोड़ना अभी चालू नहीं है। आप की डाल सकते हैं।',
    ),
  };
  const load = async () => {
    try {
      const r = (await call({ action: 'connections' })) as {
        connections: Connection[];
        whatsappSignup?: Signup | null;
      };
      setList(r.connections);
      setSignup(r.whatsappSignup ?? null);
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

  // Facebook only opens its window from the tap itself, so the SDK loads
  // ahead of time, and the sign-up window's answer is listened for here.
  useEffect(() => {
    if (!signup) return;
    loadFacebook(signup).then(setFacebook, () => setFacebook(null));
    const listen = (e: MessageEvent) => {
      const ids = signupIds(e);
      if (ids && !('cancelled' in ids)) picked.current = ids;
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, [signup]);

  const connectWithFacebook = () => {
    if (!facebook || !signup) {
      say({ provider: 'whatsapp', text: PROBLEM.FACEBOOK_UNAVAILABLE ?? '' });
      return;
    }
    picked.current = null;
    say({ provider: 'whatsapp', text: '' });
    facebook.login(
      (r) => {
        const code = r.authResponse?.code;
        if (!code) {
          say({ provider: 'whatsapp', text: PROBLEM.SIGNUP_CANCELLED ?? '' });
          return;
        }
        // Meta's code lasts 30 seconds; the window's answer comes first.
        void (async () => {
          for (let i = 0; i < 10 && !picked.current; i++)
            await new Promise((ok) => setTimeout(ok, 200));
          const ids = picked.current;
          if (!ids) {
            say({ provider: 'whatsapp', text: PROBLEM.SIGNUP_CANCELLED ?? '' });
            return;
          }
          await act('whatsapp', { action: 'whatsappConnect', code, ...ids });
        })();
      },
      {
        config_id: signup.configId,
        response_type: 'code',
        override_default_response_type: true,
        // With a partner's solution, the partner's credit line pays.
        extras: {
          setup: signup.solutionId ? { solutionID: signup.solutionId } : {},
        },
      },
    );
  };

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
            {p.id === 'whatsapp' && signup && (
              <button
                type="button"
                className="primary"
                disabled={busy || !facebook}
                onClick={connectWithFacebook}
              >
                {c
                  ? bi('Reconnect with Facebook', 'Facebook से फिर जोड़ें')
                  : bi('Connect with Facebook', 'Facebook से जोड़ें')}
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
              {p.id === 'whatsapp' && signup
                ? c
                  ? bi('Change keys', 'की बदलें')
                  : bi('Paste keys', 'की डालें')
                : c
                  ? bi('Change keys', 'की बदलें')
                  : bi('Connect', 'जोड़ें')}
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
