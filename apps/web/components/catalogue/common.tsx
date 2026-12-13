import type { CatalogueSettings } from '@mba/contracts';
import { useTranslations } from 'next-intl';

import { paise } from '../billing/common';
export type Overrides = { retail?: number; wholesale?: number; mrp?: number };
export type Item = {
  id: string;
  version: number;
  product: string;
  name: string;
  article: string;
  sku: string;
  colour: string;
  size: string;
  polish: string;
  pack: number;
  aliases: string[];
  supplier: string;
  rate: number;
  wholesale?: number;
  cost?: number;
  available: number;
  held: number;
  physical: number;
  backorders: number;
  classification: string;
  visible: boolean;
  shown: boolean;
  hideOos: boolean;
  details: Record<string, string>;
  design: Overrides;
  pricing?: { base?: number; mrp?: number; overrides: Overrides };
  photo?: string;
  positions: {
    rack: string;
    version: number;
    physical: number;
    available: number;
    held: number;
  }[];
};
export type View = {
  items: Item[];
  racks: { id: string; code: string }[];
  version: number;
  config: CatalogueSettings;
  actions: string[];
  next?: string;
  shop: string;
  methods: { name: string }[];
};
export type Result = {
  id: string;
  token: string;
  count: number;
  examples: {
    sku: string;
    before: number;
    priorWholesale?: number;
    priorMrp?: number;
    afterWholesale?: number;
    pricing: { rate: number; wholesale: number; mrp: number };
  }[];
  errors: string[];
  queued: boolean;
  image: string;
  job: {
    p: { item: string; code: string; rate: number };
    copies: number;
    qtyOnLabel: number;
  };
  rows: {
    sku: string;
    code: string;
    pieces: number;
    held: number;
    rack: string;
    delta: number;
  }[];
};
export type Run = (
  cmd: Record<string, unknown>,
  done?: (r: Result) => void,
) => Promise<void>;
export type Props = { v: View; run: Run };
export const field = (f: FormData, name: string) =>
  String(f.get(name) ?? '').trim();
export const number = (f: FormData, n: string) => Number(field(f, n));
export const amount = (f: FormData, n: string) => paise(field(f, n));
export function Field({
  name,
  value = '',
  type = 'text',
  optional = false,
  label,
}: {
  name: string;
  value?: string | number;
  type?: string;
  optional?: boolean;
  label?: string;
}) {
  const t = useTranslations('catalogue');
  return (
    <label>
      {t(label ?? name)}
      <input
        name={name}
        type={type === 'money' ? 'number' : type}
        min={type === 'number' ? 0 : undefined}
        step={type === 'money' ? '0.01' : undefined}
        required={!optional}
        defaultValue={value}
      />
    </label>
  );
}
export function Rack({
  v,
  name = 'rack',
  value,
}: {
  v: View;
  name?: string;
  value?: string;
}) {
  const t = useTranslations('catalogue');
  return (
    <label>
      {t(name)}
      <select name={name} required defaultValue={value}>
        {v.racks.map((r) => (
          <option value={r.id} key={r.id}>
            {r.code}
          </option>
        ))}
      </select>
    </label>
  );
}
export async function readFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
