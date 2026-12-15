import { parse } from '@mba/money';
import type { Parsed } from '@mba/scan';
export interface Product {
  id: string;
  code: string;
  item: string;
  type: string;
  style: string;
  color: string;
  tk: string;
  rate: number;
  item_code?: string;
  pack?: number;
  ref?: string;
  cost_code?: string;
  entry_code?: string;
  material?: string;
  collection?: string;
  mrp?: number;
  gross_wt?: string;
  net_wt?: string;
  purity?: string;
  huid?: string;
  size?: string;
  polish?: string;
  deleted?: boolean;
  created_by?: string;
  raw_scan?: string;
}
export interface Purchase {
  status: string;
  deleted?: boolean;
  items: {
    id?: string;
    bill_sr?: string;
    product_id: string;
    qty: number;
    pack?: number;
    label_pack?: number;
    label_multiplier?: number;
    print_qty?: number;
    style?: string;
    color?: string;
    rate?: number;
    entry_code?: string;
  }[];
}
export interface Location {
  id: string;
  kind: string;
  code: string;
  floor: string;
  rack: string;
  box: string;
  name: string;
}
export interface Bill {
  id: string;
  no: string;
  party_name: string;
  status: string;
  by_staff: string;
  carry_bags?: number;
  deleted?: boolean;
}
export function blankProduct(created_by = ''): Product {
  return {
    created_by,
    id: '',
    code: '',
    item: '',
    type: 'PCS',
    style: '',
    color: '',
    tk: '',
    rate: 0,
    pack: 1,
  };
}
export const toPaise = (value: string) =>
  Number(parse(value, 'INR').amountMinor);
export function fromParsed(p: Parsed, actor?: string) {
  return {
    ...blankProduct(actor),
    style: p.style ?? '',
    color: p.color ?? '',
    tk: p.tk ?? '',
    rate: toPaise(p.rate ?? '0'),
    item_code: p.icode,
    pack: Number(p.qty),
  };
}
