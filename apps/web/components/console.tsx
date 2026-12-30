'use client';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/noto-sans-devanagari/wght.css';
import './console.css';

import {
  type Checkout,
  checkout,
  type Code,
  type Command,
  command,
  type Dashboard,
  feature,
  listPrices,
  membership,
  result,
  TERMS_VERSION,
} from '@mba/contracts';
import { format } from '@mba/money';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { z } from 'zod';

import { shopModules } from '../lib/shop-navigation';
import { accountRequest, AccountRequestError } from './account/client';
import { InstallApp } from './install-app';
import { PlansShowcase } from './plans-showcase';

const money = (value: number) =>
  format({ currency: 'INR', amountMinor: BigInt(value) });
type Shop = Dashboard['shops'][number];
type Price = Dashboard['prices'][number];
type View = z.infer<typeof membership>['shops'][number];
const tabs = ['accounts', 'shops', 'plans', 'payments', 'usage', 'leads'];
const labels = ['bills', 'stickers', 'ai', 'whatsapp'];
function date(value: string | null, locale: string) {
  return value
    ? new Date(value).toLocaleDateString(locale + '-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      })
    : '—';
}
function Logo() {
  return (
    <div className="nejLogo">
      <svg
        aria-hidden="true"
        width="35"
        height="35"
        viewBox="0 0 40 40"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      >
        <path d="M20 2 37 16 20 38 3 16Z M3 16H37 M20 2 12 16 20 38 28 16Z" />
      </svg>
      Newvora
    </div>
  );
}
function useActions() {
  const t = useTranslations('nej'),
    router = useRouter();
  const [message, set] = useState(''),
    [busy, wait] = useState(false),
    lock = useRef(false);
  const [view, show] = useState<View>();
  async function send(x: Command | Checkout) {
    if (lock.current) return;
    const staff = 'action' in x;
    const checked = staff ? command.safeParse(x) : checkout.safeParse(x);
    if (!checked.success) {
      set('check');
      return;
    }
    if (
      staff &&
      ['manual', 'pause', 'change', 'price', 'revoke'].includes(x.action) &&
      !window.confirm(
        t('confirm') +
          ' · ' +
          t(x.action) +
          ('amount' in x
            ? ' ' + money(x.amount)
            : 'net' in x
              ? ' ' + money(x.net)
              : 'code' in x
                ? ' ' + t(x.code)
                : '') +
          '?',
      )
    )
      return;
    lock.current = true;
    wait(true);
    set('');
    try {
      const response = result.parse(
        await accountRequest(
          '/api/me/' + (staff ? 'console' : 'checkout'),
          'POST',
          checked.data,
        ),
      );
      if (response.url) {
        window.location.assign(response.url);
        return;
      }
      if (response.view) show(response.view);
      else {
        set('done');
        router.refresh();
      }
    } catch (e) {
      set(
        e instanceof AccountRequestError
          ? e.status === 409
            ? 'conflict'
            : e.status === 503
              ? 'unavailable'
              : 'error'
          : 'error',
      );
    } finally {
      wait(false);
      lock.current = false;
    }
  }
  return {
    send,
    busy,
    view,
    close: () => show(undefined),
    notice: (
      <div className="nejNotice" role="status">
        {message && t(message)}
      </div>
    ),
  };
}
type Send = ReturnType<typeof useActions>['send'];
function Form({
  title,
  children,
  submit,
}: {
  title: string;
  children: ReactNode;
  submit: (get: (name: string) => string) => void;
}) {
  const t = useTranslations('nej');
  function post(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    submit((name) => String(form.get(name) ?? ''));
  }
  return (
    <form onSubmit={post}>
      <h3>{t(title)}</h3>
      {children}
      <button className="primary">{t('save')}</button>
    </form>
  );
}
function Field({
  name,
  type = 'text',
  value,
  options,
}: {
  name: string;
  type?: string;
  value?: string | number;
  options?: readonly string[];
}) {
  const t = useTranslations('nej');
  return (
    <label>
      {t(name)}
      {options ? (
        <select name={name} defaultValue={value}>
          {options.map((o) => (
            <option key={o} value={o}>
              {t(o)}
            </option>
          ))}
        </select>
      ) : (
        <input
          name={name}
          type={type}
          required={name !== 'notes'}
          min={type === 'number' ? 1 : undefined}
          defaultValue={value}
        />
      )}
    </label>
  );
}
function Access({ shop }: { shop: View }) {
  const t = useTranslations('nej');
  const locale = useLocale();
  const links = shopModules(shop, locale);
  return (
    <section className="nejCard">
      <h2>{shop.name}</h2>
      <div className="nejChips">
        {links
          .filter((m) => m.available)
          .map((m) => (
            <a key={m.key} href={m.href}>
              {t(m.key === 'website_retail' ? 'website' : m.key)} →
            </a>
          ))}
      </div>
      {shop.days >= 1 && shop.days <= 3 && shop.status === 'trial' && (
        <p>{t('reminder', { days: shop.days })}</p>
      )}
      <div className="nejChips">
        {shop.features.map((f) => (
          <span key={f}>{t(f)}</span>
        ))}
      </div>
      {feature.options
        .filter((f) => !shop.features.includes(f))
        .map((f) => (
          <p key={f}>
            {t('unlock')} · {t(f)} —{' '}
            {t(
              {
                ai_labels: 'labels',
                billing: 'labels_billing',
                catalogue_stock: 'combo',
                website_retail: 'website',
                website_trade: 'website',
                erp: 'erp',
              }[f],
            )}
          </p>
        ))}
    </section>
  );
}
function Prices({
  prices,
  send,
  shop,
}: {
  prices: Price[];
  send?: Send;
  shop?: string;
}) {
  const t = useTranslations('nej');
  const hi = useLocale() === 'hi';
  return (
    <div className="nejGrid">
      {prices.map((p) => (
        <section key={p.code + p.version} className="nejCard">
          <h2>{t(p.code)}</h2>
          {!shop && send && listPrices[p.code] !== p.net && (
            <p>
              {hi ? 'नई सूची का दाम' : 'Reference price for new orders'} ·{' '}
              <b>{money(listPrices[p.code])}</b> ({listPrices[p.code]}{' '}
              {hi ? 'पैसे' : 'paise'})
            </p>
          )}
          <p>
            {t(p.code === 'build' ? 'once' : 'month')} · {money(p.net)}
          </p>
          <strong>{money(p.amount)}</strong>
          <p>{t(p.amount === p.net ? 'totalNoGst' : 'total')}</p>
          {send &&
            (shop ? (
              <button
                onClick={() =>
                  void send({
                    shop,
                    code: p.code,
                    version: p.version,
                    terms: TERMS_VERSION,
                  })
                }
              >
                {t('checkout')}
              </button>
            ) : (
              <Form
                title="price"
                submit={(get) =>
                  void send({
                    action: 'price',
                    net: Number(get('price')),
                    version: p.version,
                    code: p.code,
                  })
                }
              >
                <Field name="price" type="number" value={p.net} />
              </Form>
            ))}
        </section>
      ))}
    </div>
  );
}
export function ShopPlans({ shop = '' }: { shop?: string } = {}) {
  const t = useTranslations('nej'),
    a = useActions();
  const [data, set] = useState<z.infer<typeof membership>>(),
    [error, fail] = useState(false);
  useEffect(() => {
    void accountRequest('/api/me/access')
      .then((r) => set(membership.parse(r)))
      .catch(() => fail(true));
  }, []);
  if (!error && data) {
    return (
      <PlansShowcase
        wanted={shop}
        data={data}
        busy={a.busy}
        notice={a.notice}
        send={a.send}
      />
    );
  }
  return (
    <main className="nej standalone">
      <Logo />
      <h1>{t('plans')}</h1>
      {a.notice}
      {error ? (
        <button onClick={() => location.reload()}>{t('retry')}</button>
      ) : (
        <div className="nejSkeleton" />
      )}
    </main>
  );
}
function Details({
  shop: s,
  data,
  send,
}: {
  shop: Shop;
  data: Dashboard;
  send: Send;
}) {
  const t = useTranslations('nej'),
    locale = useLocale(),
    shop = s.id;
  const version = (code: string) =>
    data.prices.find((p) => p.code === code)?.version ?? 0;
  return (
    <>
      <div className="nejChips">
        {s.kind && <span>{t('kind_' + s.kind)}</span>}
        {s.city && <span>{s.city}</span>}
        {s.phone && (
          <a href={'tel:+91' + s.phone}>
            {t('call')} · +91 {s.phone}
          </a>
        )}
        <span>
          {t('joined')} {date(s.created, locale)}
        </span>
        {s.suspended ? (
          <button
            type="button"
            onClick={() => void send({ action: 'resume', shop })}
          >
            {t('resume')}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              const note = window.prompt(t('suspendWhy'));
              if (note?.trim())
                void send({ action: 'suspend', shop, note: note.trim() });
            }}
          >
            {t('suspend')}
          </button>
        )}
      </div>
      <div className="nejChips">
        {s.features.map((f) => (
          <span key={f}>{t(f)}</span>
        ))}
        <button onClick={() => void send({ action: 'view', shop })}>
          {t('view')}
        </button>
        <button
          type="button"
          onClick={() =>
            void send({
              action: 'grant',
              shop,
              feature: 'website_retail',
              end: new Date(Date.now() + 7 * 86400000).toISOString(),
              note: 'preview: store visit',
            })
          }
        >
          {locale === 'hi'
            ? '7-दिन वेबसाइट प्रीव्यू चालू करें'
            : 'Start 7-day website preview'}
        </button>
      </div>
      <div className="nejGrid">
        <Form
          title="grant"
          submit={(get) =>
            void send({
              action: 'grant',
              shop,
              feature: feature.parse(get('feature')),
              end: new Date(get('end') + 'T23:59:59+05:30').toISOString(),
              note: get('note'),
            })
          }
        >
          <Field name="feature" options={feature.options} />
          <Field name="end" type="date" />
          <Field name="note" />
        </Form>
        <Form
          title="extend"
          submit={(get) =>
            void send({
              action: 'trial',
              shop,
              days: Number(get('days')),
              version: s.version,
            })
          }
        >
          <p>
            {t('trialEnd')} · {date(s.trialEnd, locale)}
          </p>
          <Field name="days" type="number" value={14} />
        </Form>
        <Form
          title="manual"
          submit={(get) =>
            void send({
              action: 'manual',
              shop,
              method: get('method') === 'cash' ? 'cash' : 'bank',
              amount: Number(get('amount')),
              code: get('plan') as Exclude<Code, 'build'>,
              version: version(get('plan')),
            })
          }
        >
          <Field
            name="plan"
            options={[
              'labels',
              'labels_billing',
              'combo',
              'erp',
              'erp_suite',
              'website',
            ]}
          />
          <Field name="method" options={['cash', 'bank']} />
          <Field name="amount" type="number" />
        </Form>
        {s.grants.map((g) => (
          <section className="nejCard" key={g.id}>
            <h3>{t(g.feature)}</h3>
            <p>
              {g.note} · {date(g.end, locale)}
            </p>
            <button
              onClick={() =>
                void send({
                  action: 'revoke',
                  shop,
                  id: g.id,
                  version: g.version,
                })
              }
            >
              {t('revoke')}
            </button>
          </section>
        ))}
        {data.payments
          .filter(
            (p) =>
              p.shop === shop &&
              p.method === 'razorpay' &&
              ['charged', 'activated', 'active'].includes(p.status),
          )
          .map((p) => (
            <section className="nejCard" key={p.id}>
              <h3>{t(p.code)}</h3>
              <button
                onClick={() =>
                  void send({
                    action: 'pause',
                    shop,
                    id: p.id,
                    version: p.version,
                  })
                }
              >
                {t('pause')}
              </button>
              {p.code !== 'website' && (
                <Form
                  title="change"
                  submit={(get) =>
                    void send({
                      action: 'change',
                      shop,
                      id: p.id,
                      version: p.version,
                      priceVersion: version(get('plan')),
                      code: get('plan') as
                        | 'labels'
                        | 'labels_billing'
                        | 'combo'
                        | 'erp'
                        | 'erp_suite',
                    })
                  }
                >
                  <p>{t('timing')}</p>
                  <Field
                    name="plan"
                    options={[
                      'labels',
                      'labels_billing',
                      'combo',
                      'erp',
                      'erp_suite',
                    ].filter((v) => v !== p.code)}
                  />
                </Form>
              )}
            </section>
          ))}
      </div>
      <h2>{t('checkout')}</h2>
      <Prices prices={data.prices} shop={shop} send={send} />
    </>
  );
}
function Leads({ rows, send }: { rows: Dashboard['leads']; send: Send }) {
  return (
    <div className="nejGrid">
      {[undefined, ...rows].map((l) => (
        <Form
          key={l?.id ?? 'new'}
          title={l ? 'leads' : 'lead'}
          submit={(get) =>
            void send({
              action: 'lead',
              id: l?.id,
              version: l?.version,
              name: get('name'),
              phone: get('phone'),
              area: get('area'),
              notes: get('notes'),
              followUp: get('followUp'),
              status: get('status') as 'called',
            })
          }
        >
          <Field name="name" value={l?.name} />
          <Field name="area" value={l?.area} />
          <Field name="phone" type="tel" value={l?.phone} />
          <Field
            name="status"
            options={['called', 'meeting', 'trial', 'paying', 'lost']}
            value={l?.status}
          />
          <Field name="followUp" type="date" value={l?.followUp} />
          <Field name="notes" value={l?.notes} />
        </Form>
      ))}
    </div>
  );
}
export function Console({ data }: { data: Dashboard }) {
  const t = useTranslations('nej'),
    locale = useLocale(),
    a = useActions();
  const [tab, select] = useState('accounts'),
    [id, open] = useState(''),
    [q, search] = useState(''),
    [large, scale] = useState(false);
  const selected = data.shops.find((s) => s.id === id);
  const matches = (value: string) =>
    value.toLowerCase().includes(q.trim().toLowerCase());
  const shops = data.shops.filter((s) => matches(s.name));
  const shopName = (id: string) =>
    data.shops.find((s) => s.id === id)?.name ?? '—';
  const count = (status: string) =>
    data.shops.filter((s) => s.status === status).length;
  const nav = (name: string) => {
    select(name);
    open('');
    search('');
    a.close();
  };
  return (
    <main className={'nej ' + (large ? 'large' : '')}>
      <header>
        <Logo />
        <div>
          <button aria-pressed={large} onClick={() => scale(!large)}>
            {t('large')}
          </button>
          <a href="/website?shop=support">{t('website')} · DNS</a>
          <a href="/account">{t('account')}</a>
          <InstallApp className="install-app" />
        </div>
      </header>
      <nav>
        {tabs.map((name) => (
          <button
            key={name}
            aria-pressed={tab === name}
            onClick={() => nav(name)}
          >
            {t(name)}
          </button>
        ))}
      </nav>
      {a.notice}
      <fieldset disabled={a.busy}>
        {a.view ? (
          <>
            <button onClick={a.close}>← {t('close')}</button>
            <h1>{t('read')}</h1>
            <Access shop={a.view} />
          </>
        ) : (
          <>
            <div className="nejHeading">
              <div>
                {selected ? (
                  <button onClick={() => open('')}>← {t('back')}</button>
                ) : (
                  <small>{t('staff')}</small>
                )}
                <h1>{selected?.name ?? t(tab)}</h1>
              </div>
              {!selected && tab !== 'plans' && (
                <input
                  type="search"
                  placeholder={t('search')}
                  aria-label={t('search')}
                  value={q}
                  onChange={(e) => search(e.target.value)}
                />
              )}
            </div>
            {selected ? (
              <Details shop={selected} data={data} send={a.send} />
            ) : tab === 'accounts' ? (
              <>
                <div className="nejStats">
                  {[
                    ['accounts', data.accounts.length],
                    ['noShop', data.accounts.filter((x) => !x.shop).length],
                    [
                      'week',
                      data.accounts.filter(
                        (x) => Date.parse(x.joined) > Date.now() - 7 * 86400000,
                      ).length,
                    ],
                    ['suspended', data.shops.filter((x) => x.suspended).length],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <span>{t(String(k))}</span>
                      <strong>{v}</strong>
                    </div>
                  ))}
                </div>
                <div className="nejList">
                  <div className="nejRow captions">
                    {['person', 'all', 'status', 'joined', 'lastSignIn'].map(
                      (k) => (
                        <span key={k}>{t(k)}</span>
                      ),
                    )}
                  </div>
                  {data.accounts
                    .filter((x) => {
                      const shop = data.shops.find((s) => s.id === x.shop);
                      return matches(
                        [x.email, x.name, shop?.name, shop?.phone, shop?.city]
                          .filter(Boolean)
                          .join(' '),
                      );
                    })
                    .map((x) => {
                      const shop = data.shops.find((s) => s.id === x.shop);
                      return (
                        <button
                          key={x.id}
                          className="nejRow"
                          disabled={!shop}
                          onClick={() => {
                            if (!shop) return;
                            select('shops');
                            open(shop.id);
                          }}
                        >
                          <b>
                            <i>{(x.name ?? x.email)[0]?.toUpperCase()}</i>
                            {x.name ?? x.email}
                            {x.name && <small> {x.email}</small>}
                          </b>
                          <span>
                            {shop ? (
                              <>
                                {shop.name}
                                {shop.city && <small> · {shop.city}</small>}
                              </>
                            ) : (
                              <small>{t('noShop')}</small>
                            )}
                          </span>
                          <span>
                            {shop ? (
                              <em
                                className={
                                  shop.suspended ? 'suspended' : shop.status
                                }
                              >
                                {t(shop.suspended ? 'suspended' : shop.status)}
                              </em>
                            ) : (
                              '—'
                            )}
                            {shop?.status === 'trial' && !shop.suspended && (
                              <small>{date(shop.trialEnd, locale)}</small>
                            )}
                          </span>
                          <span>{date(x.joined, locale)}</span>
                          <span>
                            {date(x.lastSignIn, locale)}
                            <small> · {x.signIns}×</small>
                          </span>
                        </button>
                      );
                    })}
                  {!data.accounts.length && <p>{t('none')}</p>}
                </div>
              </>
            ) : tab === 'shops' ? (
              <>
                <div className="nejStats">
                  {[
                    [
                      'monthly',
                      money(data.shops.reduce((v, s) => v + s.mrr, 0)),
                    ],
                    ['active', count('active')],
                    ['trial', count('trial')],
                    ['grace', count('grace')],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <span>{t(String(k))}</span>
                      <strong>{v}</strong>
                    </div>
                  ))}
                </div>
                <div className="nejList">
                  <div className="nejRow captions">
                    {['all', 'plan', 'status', 'mrr', ...labels, 'last'].map(
                      (k) => (
                        <span key={k}>{t(k)}</span>
                      ),
                    )}
                  </div>
                  {shops.map((s) => {
                    const p = data.payments.find(
                      (p) =>
                        p.shop === s.id &&
                        p.code !== 'build' &&
                        p.code !== 'website',
                    );
                    return (
                      <button
                        key={s.id}
                        className="nejRow"
                        onClick={() => open(s.id)}
                      >
                        <b>
                          <i>{s.name[0]}</i>
                          {s.name}
                        </b>
                        <span>{p ? t(p.code) : '—'}</span>
                        <span>
                          <em className={s.status}>{t(s.status)}</em>
                          {s.status === 'trial' && (
                            <small>{date(s.trialEnd, locale)}</small>
                          )}
                        </span>
                        <span>{s.mrr ? money(s.mrr) : '—'}</span>
                        {labels.map((k) => (
                          <span key={k}>
                            <small>{t(k)} </small>
                            {s.usage.some((u) => u.metric === k)
                              ? s.usage
                                  .filter((u) => u.metric === k)
                                  .reduce((n, u) => n + u.units, 0)
                                  .toLocaleString('en-IN')
                              : '—'}
                          </span>
                        ))}
                        <span>
                          <small>{t('last')} </small>
                          {date(s.last, locale)}
                        </span>
                      </button>
                    );
                  })}
                  {!shops.length && (
                    <p>
                      {t('none')}{' '}
                      <button onClick={() => search('')}>{t('reset')}</button>
                    </p>
                  )}
                </div>
              </>
            ) : tab === 'plans' ? (
              <>
                <p>{t('future')}</p>
                <Prices prices={data.prices} send={a.send} />
              </>
            ) : tab === 'leads' ? (
              <Leads
                rows={data.leads.filter((l) =>
                  matches(l.name + ' ' + l.area + ' ' + l.phone),
                )}
                send={a.send}
              />
            ) : tab === 'usage' ? (
              <div className="nejGrid">
                {shops.map((s) => (
                  <section className="nejCard" key={s.id}>
                    <h2>{s.name}</h2>
                    <p>{t('period')}</p>
                    {s.usage.length
                      ? s.usage.map((u) => (
                          <p key={u.metric + u.provider}>
                            {t.has(u.metric) ? t(u.metric) : u.metric}{' '}
                            {u.provider} · {u.units}{' '}
                            {u.cost !== null && money(u.cost)}
                          </p>
                        ))
                      : t('none')}
                  </section>
                ))}
              </div>
            ) : (
              <div className="nejGrid">
                {!data.payments.length && t('none')}
                {data.payments
                  .filter((p) => matches(shopName(p.shop) + ' ' + p.status))
                  .map((p) => (
                    <section key={p.id} className="nejCard">
                      <h2>{shopName(p.shop)}</h2>
                      <p>
                        {t(p.code)} · {date(p.date, locale)}
                      </p>
                      <strong>{money(p.amount)}</strong>
                      <p>
                        {t(p.status)} ·{' '}
                        {p.method === 'razorpay' ? 'Razorpay' : t(p.method)}
                      </p>
                      <p>{p.invoice}</p>
                      {p.events.map((event, i) => (
                        <p key={i}>{event}</p>
                      ))}
                    </section>
                  ))}
              </div>
            )}
          </>
        )}
      </fieldset>
    </main>
  );
}
