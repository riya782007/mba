import { scan } from '@mba/billing';
import { qrSvg } from '@mba/labels';
import { formatPaise as money } from '@mba/pricing';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { decimal } from '../billing/common';
import {
  amount,
  Field,
  field,
  type Item,
  number,
  type Props,
  Rack,
  rackLabel,
  readFile,
  type Result,
  StickerCodes,
} from './common';

// The code the counter will read from this sticker, so scanning it later finds this item.
const stickerCode = (raw: string) => {
  const tag = scan(raw);
  if (
    tag.kind === 'location' ||
    tag.kind === 'carton' ||
    tag.code.startsWith('{') ||
    tag.code.startsWith('[') ||
    /^https?:\/\//i.test(tag.code)
  )
    return '';
  return tag.code.trim().toUpperCase();
};
const tags = ['category', 'subcategory', 'style', 'tags'];
const details = (data: FormData) =>
  Object.fromEntries(tags.map((k) => [k, field(data, k)]));
const aliases = (data: FormData) =>
  field(data, 'aliases')
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);
const tiers = ['wholesale', 'retail', 'mrp'] as const;
const overrides = (data: FormData, prefix = '') =>
  Object.fromEntries(
    tiers
      .filter((k) => field(data, prefix + k))
      .map((k) => [k, amount(data, prefix + k)]),
  );
export function Create({
  run,
  parent,
  done,
}: {
  run: Props['run'];
  parent?: Item;
  done: () => void;
}) {
  const t = useTranslations('catalogue');
  const [manual, setManual] = useState(false);
  return (
    <form
      className="box"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        void run(
          {
            action: 'create',
            product: parent?.product,
            name: parent?.name ?? field(f, 'name'),
            supplier: parent?.supplier ?? field(f, 'supplier'),
            article: parent?.article ?? field(f, 'article'),
            colour: field(f, 'colour'),
            size: field(f, 'size'),
            polish: field(f, 'polish'),
            sku: field(f, 'sku'),
            aliases: aliases(f),
            details: details(f),
            pack: number(f, 'pack'),
            ...(manual
              ? { rate: amount(f, 'retail') }
              : { base: amount(f, 'base') }),
          },
          done,
        );
      }}
    >
      <h2>{t(parent ? 'addVariant' : 'newDesign')}</h2>
      {!parent && (
        <>
          <div className="fields">
            <Field name="name" />
            <Field name="supplier" />
            <Field name="article" />
          </div>
          <div className="fields">
            {tags.map((k) => (
              <Field key={k} name={k} optional />
            ))}
          </div>
        </>
      )}
      <div className="fields">
        <label>
          {t('sku')}
          <input
            name="sku"
            required
            pattern="[A-Za-z0-9]{4,24}"
            placeholder="NEJ0001"
          />
        </label>
        <Field name="colour" optional />
        <Field name="size" optional />
        <Field name="polish" optional />
      </div>
      <div className="fields">
        <StickerCodes read={stickerCode} />
        <Field name="pack" type="number" value={1} />
        <label>
          <input
            type="checkbox"
            checked={manual}
            onChange={(e) => setManual(e.target.checked)}
          />
          {t('variantRates')}
        </label>
        <Field
          key={String(manual)}
          name={manual ? 'retail' : 'base'}
          type="money"
        />
      </div>
      <button>{t('save')}</button>
    </form>
  );
}
/** The AI product writer's draft: a title, one line and search words. */
export type ProductDraft = {
  name: string;
  description: string;
  category: string;
  subcategory: string;
  tags: string;
};
export type Write = (variant: string) => Promise<ProductDraft | string>;
export function Edit({
  v,
  run,
  items,
  done,
  write,
}: Props & { items: Item[]; done: () => void; write?: Write }) {
  const t = useTranslations('catalogue'),
    hi = useLocale() === 'hi';
  const bi = (en: string, h: string) => (hi ? h : en);
  const [draft, setDraft] = useState<ProductDraft>();
  // Remount generated fields only. Never reset a shop's scanned aliases or
  // overwrite manual changes made before or during a writing request.
  const [edited, markEdited] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const item = items[0];
  if (!item) return null;
  const targets = items.map(({ id, version }) => ({ id, version }));
  const single = items.length === 1;
  return (
    <>
      {v.actions.includes('edit') && (
        <details
          className="box"
          open={open}
          onToggle={(e) => setOpen(e.currentTarget.open)}
        >
          <summary>
            {t('edit')} · {items.length}
          </summary>
          {items.length === 1 && write && (
            <div className="ai-write">
              <button
                type="button"
                disabled={busy || !item.photo}
                onClick={async () => {
                  setBusy(true);
                  setNote('');
                  const r = await write(item.id);
                  setBusy(false);
                  if (typeof r === 'string') setNote(r);
                  else {
                    setDraft(r);
                    setNote(
                      bi(
                        'AI draft below. Check every word and change anything, then Save. Nothing changes until you save.',
                        'नीचे AI का ड्राफ़्ट है। हर शब्द जाँचें, जो चाहें बदलें, फिर सेव करें। सेव करने तक कुछ नहीं बदलता।',
                      ),
                    );
                  }
                }}
              >
                {busy
                  ? bi('Writing…', 'लिख रहे हैं…')
                  : bi('✨ Write with AI', '✨ AI से लिखें')}
              </button>
              <small>
                {item.photo
                  ? bi(
                      'Uses your AI allowance. Keeps your edits and scanned codes.',
                      'AI कोटा लगेगा। आपके बदलाव और स्कैन किए कोड सुरक्षित रहेंगे।',
                    )
                  : bi('Add a photo first.', 'पहले फ़ोटो जोड़ें।')}
              </small>
              {note && <p role="status">{note}</p>}
            </div>
          )}
          <form
            onInput={(e) => {
              const el = e.target;
              if (
                el instanceof HTMLInputElement &&
                ['name', ...tags].includes(el.name)
              ) {
                const { name, value } = el;
                markEdited((prev) => ({ ...prev, [name]: value }));
              }
            }}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(
                {
                  action: 'edit',
                  targets,
                  details: details(f),
                  ...(single
                    ? { name: field(f, 'name'), aliases: aliases(f) }
                    : {}),
                },
                done,
              );
            }}
          >
            {single && (
              <div className="fields">
                <Field
                  key={draft?.name}
                  name="name"
                  value={edited.name ?? (draft?.name || item.name)}
                />
                <StickerCodes value={item.aliases} read={stickerCode} />
              </div>
            )}
            <p>{t('replace')}</p>
            <div className="fields">
              {tags.map((k) => (
                <Field
                  name={k}
                  value={
                    edited[k] ??
                    ((draft &&
                      (k === 'style'
                        ? draft.description
                        : draft[k as 'category' | 'subcategory' | 'tags'])) ||
                      item.details[k] ||
                      '')
                  }
                  key={k + JSON.stringify(draft)}
                  optional
                />
              ))}
            </div>
            <button disabled={busy}>{t('save')}</button>
          </form>
        </details>
      )}
      {v.actions.includes('visibility') && (
        <details className="box">
          <summary>{t('visibility')}</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(
                {
                  action: 'visibility',
                  targets,
                  visible: f.has('visible'),
                  hideOos: f.has('hideOos'),
                },
                done,
              );
            }}
          >
            <label>
              <input
                name="visible"
                type="checkbox"
                defaultChecked={item.visible}
              />
              {t('visible')}
            </label>
            <label>
              <input
                name="hideOos"
                type="checkbox"
                defaultChecked={item.hideOos}
              />
              {t('hideOos')}
            </label>
            <button>{t('save')}</button>
          </form>
        </details>
      )}
    </>
  );
}
export function Detail({
  item,
  v,
  run,
  done,
  write,
}: Props & { item: Item; done: () => void; write?: Write }) {
  const t = useTranslations('catalogue'),
    [label, print] = useState<Result['job']>(),
    [image, show] = useState<string>();
  const can = (key: string) => v.actions.includes(key);
  const { version, id: variant, pricing } = item;
  const pins = pricing?.overrides ?? { retail: item.rate };
  const [mode, setMode] = useState(
    can('count')
      ? 'count'
      : can('move')
        ? 'move'
        : can('add')
          ? 'add'
          : 'remove',
  );
  const [add, newVariant] = useState(false);
  const [rack, choose] = useState(
    item.positions[0]?.rack ?? v.racks[0]?.id ?? '',
  );
  const pos = item.positions.find((p) => p.rack === rack);
  const hi = useLocale() === 'hi';
  // Pieces billed before any stock was entered sit as a shortfall on "No rack yet".
  const owed = item.positions.find((p) => p.physical < 0);
  const shelves = v.racks.filter(
    (r) => r.code !== '~UNASSIGNED' && r.id !== owed?.rack,
  );
  return (
    <>
      <section className="box">
        <div className="bar">
          <h2>
            {item.name} · {item.sku}
          </h2>
          <button onClick={done}>{t('close')}</button>
        </div>
        <p>
          {[item.supplier, item.article, item.colour, ...item.aliases]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <div className="bar">
          {[
            t('retail') + ' ' + money(item.rate),
            item.wholesale ? t('wholesale') + ' ' + money(item.wholesale) : '',
            pricing?.mrp ? 'MRP ' + money(pricing.mrp) : '',
            can('cost') ? t('cost') + ' ' + money(item.cost ?? 0) : '',
          ]
            .filter(Boolean)
            .map((r) => (
              <strong key={r}>{r}</strong>
            ))}
        </div>
        {item.photo && (
          <button
            onClick={() =>
              run({ action: 'image', variant }, (r) => show(r.image))
            }
          >
            {t('photo')}
          </button>
        )}
        {image && <img className="fullPhoto" alt={item.name} src={image} />}
        {can('edit') && (
          <label>
            {t('upload')}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file)
                  await run({
                    action: 'photo',
                    variant,
                    version,
                    data: await readFile(file),
                  });
              }}
            />
          </label>
        )}
      </section>
      <Edit items={[item]} v={v} run={run} done={done} write={write} />
      {can('edit') && can('price') && (
        <>
          <button aria-pressed={add} onClick={() => newVariant(!add)}>
            {t('addVariant')}
          </button>
          {add && <Create run={run} parent={item} done={done} />}
        </>
      )}
      {can('price') && (
        <details className="box">
          <summary>{t('price')}</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(
                {
                  action: 'price',
                  variant,
                  version,
                  base: field(f, 'base') ? amount(f, 'base') : undefined,
                  overrides: overrides(f),
                  ...(f.has('applyDesign')
                    ? { design: overrides(f, 'd') }
                    : {}),
                  approveBelowCost: f.has('approve'),
                },
                done,
              );
            }}
          >
            <p>{t('inherit')}</p>
            <Field
              name="base"
              type="money"
              value={pricing?.base ? decimal(pricing.base) : ''}
              optional
            />
            <h2>{t('variantRates')}</h2>
            <div className="fields">
              {tiers.map((k) => (
                <Field
                  key={k}
                  name={k}
                  value={pins[k] ? decimal(pins[k]) : ''}
                  type="money"
                  optional
                />
              ))}
            </div>
            <label>
              <input name="applyDesign" type="checkbox" />
              {t('applyDesign')}
            </label>
            <div className="fields">
              {tiers.map((k) => (
                <Field
                  key={k}
                  name={'d' + k}
                  label={k}
                  type="money"
                  value={item.design[k] ? decimal(item.design[k]) : ''}
                  optional
                />
              ))}
            </div>
            {can('settings') && (
              <label>
                <input name="approve" type="checkbox" />
                {t('approve')}
              </label>
            )}
            <button>{t('save')}</button>
          </form>
        </details>
      )}
      <section className="box">
        <h2>{t('stock')}</h2>
        {owed && (
          <form
            className="settle"
            role="status"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(
                {
                  action: 'move',
                  variant,
                  rack: field(f, 'from'),
                  toVariant: variant,
                  toRack: owed.rack,
                  pieces: number(f, 'pieces'),
                  reason: t('settleReason'),
                },
                done,
              );
            }}
          >
            <p>{t('soldBefore', { n: -owed.physical })}</p>
            {shelves.length > 0 ? (
              <div className="fields">
                <label>
                  {t('settleFrom')}
                  <select name="from" required>
                    {shelves.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code}
                      </option>
                    ))}
                  </select>
                </label>
                <Field name="pieces" type="number" value={-owed.physical} />
                <button className="primary">{t('settle')}</button>
              </div>
            ) : (
              <p>{t('settleNoRack')}</p>
            )}
          </form>
        )}
        {item.backorders > 0 && (
          <p role="status">
            {t('backorders')} · {item.backorders}
          </p>
        )}
        <label>
          {t('rack')}
          <select value={rack} onChange={(e) => choose(e.target.value)}>
            {v.racks.map((r) => (
              <option key={r.id} value={r.id}>
                {rackLabel(r.code, hi)}
              </option>
            ))}
          </select>
        </label>
        <div className="bar">
          {(['physical', 'held', 'available'] as const).map((k) => (
            <span key={k}>
              {t(k)} <b>{pos?.[k] ?? 0}</b>
            </span>
          ))}
        </div>
        {rack && ['add', 'remove', 'count', 'move'].some(can) && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const base = {
                variant,
                rack,
                pieces: number(f, 'pieces'),
                reason: field(f, 'reason'),
              };
              void run(
                mode === 'move'
                  ? {
                      action: 'move',
                      ...base,
                      toRack: field(f, 'toRack'),
                      toVariant: field(f, 'toVariant'),
                    }
                  : {
                      action: 'adjust',
                      ...base,
                      mode,
                      negative: f.has('negative'),
                      version: pos?.version ?? 0,
                    },
                done,
              );
            }}
          >
            <div className="fields">
              <label>
                {t('action')}
                <select
                  required
                  value={mode}
                  onChange={(e) => setMode(e.target.value)}
                >
                  <option value="">{t('select')}</option>
                  {['count', 'add', 'remove', 'opening', 'correction', 'move']
                    .filter(
                      (k) =>
                        can(k) ||
                        k === 'correction' ||
                        (k === 'opening' && can('count')),
                    )
                    .map((k) => (
                      <option key={k} value={k}>
                        {t(k)}
                      </option>
                    ))}
                </select>
              </label>
              <Field name="pieces" type="number" />
            </div>
            {mode === 'count' && <p>{t('counts')}</p>}
            {mode === 'correction' && (
              <label>
                <input type="checkbox" name="negative" />
                {t('remove')}
              </label>
            )}
            {mode === 'move' && (
              <div className="fields">
                <Rack v={v} name="toRack" />
                <label>
                  {t('toVariant')}
                  <select name="toVariant" defaultValue={variant}>
                    {v.items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.sku}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <Field name="reason" />
            <button className="primary">{t('saveStock')}</button>
          </form>
        )}
      </section>
      {can('print') && (
        <details className="box">
          <summary>{t('print')}</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(
                {
                  action: 'print',
                  variant,
                  pack: number(f, 'pack'),
                  counter: field(f, 'counter'),
                  copies: number(f, 'copies'),
                },
                (r) => print(r.job),
              );
            }}
          >
            <div className="fields">
              <Field name="counter" value="Main" />
              <Field name="copies" type="number" value={1} />
              <label>
                {t('pack')}
                <select name="pack">
                  {[...new Set([1, item.pack])].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
            </div>
            <button>{t('print')}</button>
          </form>
          {label && (
            <>
              <button onClick={() => window.print()}>
                {t('browserPrint')}
              </button>
              <div className="stickers">
                {Array.from({ length: label.copies }, (_, i) => (
                  <div key={i}>
                    <img
                      alt={label.p.code}
                      src={
                        'data:image/svg+xml,' +
                        encodeURIComponent(
                          qrSvg(
                            [
                              'RJ2',
                              label.p.code,
                              label.qtyOnLabel,
                              label.p.rate,
                            ].join('-'),
                          ).svg,
                        )
                      }
                    />
                    <b>
                      {label.p.item} · {money(label.p.rate)} ×{' '}
                      {label.qtyOnLabel}
                    </b>
                    <span>{label.p.code}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </details>
      )}
    </>
  );
}
