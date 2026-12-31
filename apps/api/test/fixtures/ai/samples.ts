import { billDraft, labelLook, type LabelRole } from '@mba/ai';
import { barcode1dSvgPath, encodeBarcode1d, qrSvg } from '@mba/labels';
import sharp from 'sharp';

type Sample = {
  kind: 'bill' | 'label';
  name: string;
  expected: unknown;
  render: () => Promise<Buffer>;
};
const jpeg =
  (width: number, height: number, drawing: string, angle = 0) =>
  () =>
    sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fffdf7"/><g fill="#15243b" font-family="Noto Sans Devanagari, DejaVu Sans" font-size="25">${drawing}</g></svg>`,
      ),
    )
      .rotate(angle, { background: '#dedfd8' })
      .jpeg({ quality: 88 })
      .toBuffer();
const text = (x: number, y: number, value: string | number) =>
  `<text x="${x}" y="${y}">${value}</text>`;
const hi = (s: string) =>
  s.replace(/[0-9]/g, (d) => String.fromCharCode(0x966 + Number(d)));
// Draw a pen-written 360 with uneven baselines. Intentionally not a font.
const ink360 =
  '<g transform="translate(977,165) skewX(-9)" fill="none" stroke="#143ca5" stroke-width="3" stroke-linecap="round"><path d="M0 1Q24 -5 8 12C30 9 13 37 0 25M37 0C14 15 23 41 37 24Q43 8 24 16M57 3C46 -1 38 29 51 28C65 29 65 -2 55 2"/></g>';
type Row = [
  string,
  'piece' | 'packet' | 'box' | 'dozen',
  number,
  number,
  number?,
];
function makeBill(
  id: number,
  name: string,
  rows: Row[],
  opts: {
    angle?: number;
    hindi?: boolean;
    ink?: boolean;
    gst?: boolean;
    freight?: number;
    error?: boolean;
    mrp?: boolean;
  } = {},
): Sample {
  const fmt = (n: number) => (opts.hindi ? hi(String(n)) : String(n));
  const money = (n: number) => fmt(n / 100);
  const bill = String(id).padStart(4, '0');
  const lines = rows.map(([item, unit, quantity, cost, pack], i) => ({
    sr: String(i + 1),
    article: 'A0' + (i + 1),
    name: item,
    unit,
    pack: pack ?? null,
    quantity,
    cost,
    amount: quantity * cost + (i === 0 && opts.error ? 100 : 0),
    rate: null,
  }));
  const subtotal = lines.reduce((s, l) => s + l.amount, 0);
  const tax = opts.gst ? Math.round(subtotal * 0.03) : null,
    freight = opts.freight ?? null,
    total = subtotal + (tax ?? 0) + (freight ?? 0);
  const expected = billDraft.parse({
    supplier: 'SAMPLE',
    bill,
    date: '2026-12-19',
    lineCount: lines.length,
    lines,
    tax,
    freight,
    total,
  });
  const cols = [20, 90, 390, 550, 705, 818, 970];
  const row = (y: number, values: string[]) =>
    values.map((v, i) => text(cols[i] ?? 0, y, v)).join('');
  const last = 145 + lines.length * 50;
  const art =
    text(20, 44, 'Supplier SAMPLE') +
    text(420, 44, 'Bill ' + bill) +
    text(785, 44, '19 Dec 2026') +
    row(95, [
      'No',
      'Description',
      'Article',
      'Unit',
      'Qty',
      'Cost ₹',
      'Amount ₹',
    ]) +
    lines
      .map(
        (l, i) =>
          '<path stroke="#a0b9bb" d="M10 ' +
          (110 + i * 50) +
          'h1120"/>' +
          row(145 + i * 50, [
            l.sr,
            l.name,
            l.article,
            l.unit + (l.pack ? ' x' + fmt(l.pack) : ''),
            fmt(l.quantity),
            money(l.cost),
            money(l.amount),
          ]),
      )
      .join('') +
    (tax ? text(20, last, 'GST 3%   ₹' + money(tax)) : '') +
    (freight ? text(370, last, 'Freight ₹' + money(freight)) : '') +
    (opts.mrp ? text(25, last, 'MRP ₹999   •   ABX') : '') +
    text(790, last, 'Total ₹') +
    (opts.ink ? ink360 : text(970, last, money(total)));
  return {
    name,
    kind: 'bill',
    expected,
    render: jpeg(1150, last + 64, art, opts.angle),
  };
}
function tag(
  name: string,
  code: 'qr' | 'code128' | 'ean13' | 'none',
  fields: [LabelRole, string][],
  side: 'left' | 'right' = 'left',
  angle = 0,
): Sample {
  const x = side === 'left' ? 65 : 500;
  const barcode =
    code === 'qr'
      ? qrSvg('SAMPLE01').svg.replace(
          '<svg ',
          `<svg x="${x}" y="55" width="200" height="200" `,
        )
      : code === 'none'
        ? ''
        : `<path fill="black" d="${barcode1dSvgPath(encodeBarcode1d(code === 'ean13' ? '890123456789' : 'SAMPLE01', code).modules, x - 35, 80, 300, 130)}"/>`;
  const expected = labelLook.parse({
    shape: 'rect',
    code,
    codeSide: side,
    currency: '₹',
    fields: fields.map(([role, value]) => ({ role, text: value })),
  });
  return {
    name,
    kind: 'label',
    expected,
    render: jpeg(
      810,
      320,
      barcode +
        fields
          .map(([, s], i) =>
            text(side === 'left' && code !== 'none' ? 380 : 50, 53 + i * 54, s),
          )
          .join(''),
      angle,
    ),
  };
}
export const samples: Sample[] = [
  makeBill(1, 'single', [['Ring', 'piece', 2, 12500]]),
  makeBill(2, 'tilted packets', [['Drops', 'packet', 4, 45000, 12]], {
    angle: -6,
  }),
  makeBill(3, 'ink total', [['Stud', 'piece', 3, 12000]], {
    ink: true,
    angle: 2,
  }),
  makeBill(
    4,
    'Hindi numerals',
    [
      ['पायल', 'piece', 5, 7600],
      ['झुमका', 'piece', 3, 32400],
    ],
    { hindi: true },
  ),
  makeBill(5, 'GST and freight', [['Anklet 92.5 6g', 'box', 2, 260000, 6]], {
    gst: true,
    freight: 2500,
  }),
  makeBill(6, 'dozens', [['Chain', 'dozen', 2, 19250]], { angle: 4 }),
  makeBill(7, 'MRP and code', [['Stud 250mg', 'piece', 3, 42500]], {
    mrp: true,
  }),
  makeBill(8, 'paise', [['Ring 22K 2g', 'piece', 3, 310075]], { gst: true }),
  makeBill(9, 'printed mismatch', [['Chain', 'piece', 4, 10000]], {
    error: true,
  }),
  makeBill(
    10,
    'dense repeated articles',
    Array.from(
      { length: 12 },
      (_, i) => ['Bangle', 'piece', i + 1, 3500 + i * 50] as Row,
    ),
    { angle: -2 },
  ),
  tag('packet QR', 'qr', [
    ['item', 'Bangle'],
    ['qty', '6 PCS'],
    ['rate', '₹360'],
    ['cost_code', 'ABX'],
  ]),
  tag(
    'stock barcode',
    'code128',
    [
      ['article', 'R-004'],
      ['item', 'Stud'],
      ['rate', '₹145'],
    ],
    'right',
    3,
  ),
  tag('MRP and sale', 'ean13', [
    ['item', 'Chain'],
    ['mrp', 'MRP ₹999'],
    ['rate', '₹699'],
  ]),
  tag(
    'Hindi tag',
    'qr',
    [
      ['item', 'झुमका'],
      ['rate', '₹२४०'],
    ],
    'right',
    -3,
  ),
  tag('purity', 'none', [
    ['item', 'Ring'],
    ['weight', '2.5 g'],
    ['purity', '22K'],
    ['rate', '₹18900'],
  ]),
];
