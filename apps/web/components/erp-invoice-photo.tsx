import { normalize } from '@mba/labels';
import { useState } from 'react';

import { invoiceRows } from '../lib/trade-review';
import { accountRequest, AccountRequestError } from './account/client';
import { compress, readResult, repeatedSerials, rupees } from './labels/model';

// Only emit SKU candidates at a whole-paise per-piece price. This comparison
// never posts label stock, creates a receipt or guesses the pack conversion.
export function photoInvoice(value: unknown, vendor: string) {
  const data = readResult.parse(value);
  const rows: string[] = [];
  let goods = 0;
  const totals: Record<string, number> = {};
  const issue = (
    code: 'supplier' | 'reference' | 'rows' | 'amount' | 'units' | 'code',
  ) => ({ code, data, text: '' });
  if (!data.supplier || normalize(data.supplier) !== normalize(vendor))
    return issue('supplier');
  if (!data.bill?.trim() || data.bill.length > 40) return issue('reference');
  if (
    !data.lines.length ||
    data.lines.length > 250 ||
    data.lineCount !== data.lines.length ||
    repeatedSerials(data.lines).length
  )
    return issue('rows');
  for (const line of data.lines) {
    const { article, quantity: qty, cost, amount, unit, pack } = line;
    if (!article?.trim() || /[\t\r\n]/.test(article)) return issue('code');
    const scale =
      unit === 'piece'
        ? 1
        : unit === 'dozen' && (pack == null || pack === 12)
          ? 12
          : unit === 'packet' || unit === 'box'
            ? pack
            : 0;
    if (
      !unit ||
      !scale ||
      !Number.isSafeInteger(scale) ||
      scale < 1 ||
      !qty ||
      !Number.isSafeInteger(qty) ||
      qty < 1 ||
      !Number.isSafeInteger(qty * scale * 1000)
    )
      return issue('units');
    if (
      !cost ||
      !Number.isSafeInteger(cost) ||
      cost < 1 ||
      cost % scale !== 0 ||
      !Number.isSafeInteger(qty * cost) ||
      qty * cost !== amount
    )
      return issue('amount');
    totals[unit] = (totals[unit] ?? 0) + qty;
    goods += amount;
    rows.push([article.trim(), qty * scale, rupees(cost / scale)].join('\t'));
  }
  if (
    Object.entries(data.printedQuantities ?? {}).some(
      ([unit, n]) => n != null && n !== (totals[unit] ?? 0),
    )
  )
    return issue('units');
  if (
    !Number.isSafeInteger(goods) ||
    goods + (data.tax ?? 0) + (data.freight ?? 0) !== data.total
  )
    return issue('amount');
  const text = rows.join('\n');
  if (invoiceRows(text).length !== rows.length) return issue('code');
  return { code: 'ok' as const, data, text };
}
export function InvoicePhoto({
  org,
  vendor,
  bi,
  review,
}: {
  org: string;
  vendor: string;
  bi: (en: string, hi: string) => string;
  review: (text: string, ref: string) => void;
}) {
  const [src, set] = useState(''),
    [busy, wait] = useState(false),
    [result, show] = useState<ReturnType<typeof photoInvoice>>(),
    [error, say] = useState('');
  const help = {
    supplier: bi(
      'Choose the same vendor as on the invoice.',
      'बिल वाला वेंडर चुनें।',
    ),
    reference: bi('Check the invoice number.', 'बिल नंबर जाँचें।'),
    rows: bi('Check missing or repeated rows.', 'छूटी या दोहराई पंक्तियाँ जाँचें।'),
    units: bi(
      'Check pack sizes and printed quantity totals.',
      'पैक का आकार और मात्रा का योग जाँचें।',
    ),
    amount: bi(
      'Check unit costs, amounts, tax, freight and net. A fractional paise rate needs manual review.',
      'दर, राशि, कर, भाड़ा और योग जाँचें। पैसे से छोटी दर हाथ से जाँचें।',
    ),
    code: bi(
      'Check missing or repeated articles.',
      'खाली या दोहराए आर्टिकल जाँचें।',
    ),
    ok: bi(
      'Verify every article against the ERP SKU and the delivered pieces.',
      'हर आर्टिकल ERP SKU से और मात्रा मिली खेप से मिलाएँ।',
    ),
  };
  return (
    <div>
      <label>
        {bi('Supplier bill photo', 'सप्लायर बिल की फ़ोटो')}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={busy}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            e.target.value = '';
            set('');
            show(undefined);
            say('');
            wait(true);
            try {
              set(await compress(file));
            } catch {
              say(
                bi(
                  'Choose a clear JPG, PNG or WebP under 15 MB.',
                  '15 MB से छोटी साफ़ फ़ोटो चुनें।',
                ),
              );
            } finally {
              wait(false);
            }
          }}
        />
      </label>
      {src && (
        <>
          <a href={src} download="invoice-review.jpg">
            <img
              alt={bi('Invoice preview', 'बिल प्रिव्यू')}
              style={{ maxWidth: '100%', maxHeight: 200 }}
              src={src}
            />
          </a>
          <p>
            {bi(
              'Uses your AI Labels allowance and shop consent. The readers selected in Labels may receive the photo. Check the draft. No stock or labels are created.',
              'AI लेबल्स की सीमा और दुकान की सहमति लागू है। लेबल्स में चुने गए रीडर को फ़ोटो जा सकती है। ड्राफ़्ट जाँचें। स्टॉक या लेबल नहीं बनते।',
            )}
          </p>
          <button
            type="button"
            disabled={busy || !vendor}
            onClick={async () => {
              wait(true);
              show(undefined);
              say('');
              try {
                const value = await accountRequest(
                  '/api/me/labels/' + encodeURIComponent(org),
                  'POST',
                  { action: 'read', expected: 0, data: src.split(',')[1] },
                );
                show(photoInvoice(value, vendor));
              } catch (e) {
                say(
                  e instanceof AccountRequestError &&
                    e.code === 'AI_CONSENT_REQUIRED'
                    ? bi(
                        'Ask the owner to review consent in Labels.',
                        'मालिक से लेबल्स में सहमति जाँचने को कहें।',
                      )
                    : bi(
                        'Reader unavailable. Check Labels access and allowance or paste invoice lines.',
                        'रीडर उपलब्ध नहीं। लेबल्स की अनुमति और सीमा जाँचें या पंक्तियाँ पेस्ट करें।',
                      ),
                );
              } finally {
                wait(false);
              }
            }}
          >
            {busy
              ? bi('Reading…', 'पढ़ रहे हैं…')
              : bi('Read invoice photo', 'बिल फ़ोटो पढ़ें')}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {result && (
        <div role="status">
          <p>
            {result.data.supplier} · {result.data.bill} ·{' '}
            {result.data.date || '—'} · ₹{rupees(result.data.total) || '—'}
          </p>
          <p>{help[result.code]}</p>
          {result.data.lines.map((l, i) => (
            <p key={i}>
              {l.sr ?? i + 1} · {l.article} · {l.name} · {l.quantity} {l.unit}{' '}
              {l.pack ? ' × ' + l.pack : ''} · ₹{rupees(l.amount) || '—'}
            </p>
          ))}
          {result.code === 'ok' && (
            <button
              type="button"
              onClick={() => review(result.text, result.data.bill ?? '')}
            >
              {bi('Compare as pieces', 'पीस में मिलाएँ')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
