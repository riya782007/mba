import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

import { type BillingAction } from '@mba/authz';
import {
  type BillingView,
  type BillKind,
  type DocumentRow,
  type Entry,
  type KachhaReport,
  legacySticker,
  matchesSticker,
  type Party,
  quote,
  type RackStock,
  ratio,
  returnValue,
  scan,
  type Snapshot,
} from '@mba/billing';
import {
  type BillingCommand,
  type BillingSettings,
  type BillInput,
} from '@mba/contracts';
import { type ScopedTransaction } from '@mba/db';
import { normalize } from '@mba/labels';
import { fifo } from '@mba/ledger';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { type Mode, type Paid, postBillingDoc } from './erp-channels';
import { provision } from './erp-provision';
import { AccountProblem } from './errors';
import { assertFeature } from './plans';

export function fail(code: string, status = 422): never {
  throw new AccountProblem(status, code);
}
type Session = {
  tx: ScopedTransaction;
  user: string;
  org: string;
  key: string;
  config: BillingSettings;
  actions: BillingAction[];
  owner: boolean;
  version: number;
  shop: string;
};
type Tender = { method: string; amount: number };
// Items listed but never stocked can still be billed (owner, 31 Dec): they appear
// once, on the shop's "no rack yet" place, and the sale takes that place below zero.
const stockSql = sql`select v.id variant,r.id rack,r.code location,p.name,v.sku,p.article,v.colour,s.pieces::float8 pieces,coalesce((v.pricing->>'rate')::int,v.rate_paise::int) rate,(v.pricing->>'wholesale')::int wholesale,coalesce(v.aliases,'[]'::jsonb) aliases
from stock s join rack r on r.id=s.rack_id join variant v on v.id=s.variant_id join product p on p.id=v.product_id
union all
select v.id variant,unassigned_rack(v.org_id) rack,'~UNASSIGNED' location,p.name,v.sku,p.article,v.colour,0::float8 pieces,coalesce((v.pricing->>'rate')::int,v.rate_paise::int) rate,(v.pricing->>'wholesale')::int wholesale,coalesce(v.aliases,'[]'::jsonb) aliases
from variant v join product p on p.id=v.product_id where not exists(select 1 from stock s where s.variant_id=v.id)`;
const docsSql = sql`select b.id,b.version,b.number,b.kind,b.state,b.snapshot,b.total::float8 total,b.created_at::text date,b.source_id as source,b.returned,b.reason,b.website_order_id as "websiteOrder",b.dispatch,
coalesce((select sum(amount) from billing_entry where bill_id=b.id),0)::float8 due from bill b`;
const problem = () => fail('VERSION_CONFLICT', 409);
// Kachha code: a 4 to 8 digit code kept only as a salted scrypt hash.
const kachhaHash = (code: string, salt: string) =>
  scryptSync(code, salt, 64).toString('hex');
// Estimates (kachha bills) are hidden from anyone without the estimate
// permission when the shop bills both kachha and pakka.
const hidesKachha = (s: Session) =>
  s.config.style === 'both' && !s.owner && !s.actions.includes('estimate');
// Archived (voided) estimates leave everyone's lists but the owner's.
const hidesArchived = (s: Session) => s.config.style === 'both' && !s.owner;
export class BillingBook {
  constructor(private readonly s: Session) {}
  need(a: BillingAction) {
    if (!this.s.actions.includes(a)) fail('FORBIDDEN', 403);
  }
  async view(
    x: Extract<BillingCommand, { action: 'view' }>,
  ): Promise<BillingView> {
    const { tx, user, actions, config, version, shop, owner } = this.s;
    const active = !!(
      await tx.execute(
        sql`select 1 from shop_entitlement where feature='billing' and starts_at<=now() and ends_at>now() and revoked_at is null`,
      )
    ).rowCount;
    const history = actions.includes('history');
    if (!active && !history) fail('feature_locked', 402);
    const search = x.query?.trim() ?? '';
    const stock =
      active &&
      (actions.includes('sell') ||
        actions.includes('estimate') ||
        actions.includes('openReturn'))
        ? (
            await tx.execute<RackStock>(
              sql`select * from (${stockSql}) s order by s.sku,s.location`,
            )
          ).rows
        : [];
    const customers =
      history ||
      actions.some((a) => ['sell', 'estimate', 'receive', 'credit'].includes(a))
        ? (
            await tx.execute<Party>(
              sql`select id,name,phone,address,gstin,state,code from billing_customer order by name`,
            )
          ).rows
        : [];
    const documents = history
      ? (
          await tx.execute<DocumentRow>(sql`${docsSql} where (${x.before ?? null}::uuid is null or b.id<${x.before ?? null}::uuid)
 and (${!hidesKachha(this.s)} or b.kind<>'estimate')
 and (${!hidesArchived(this.s)} or b.kind<>'estimate' or b.state<>'void')
 and (${!search} or position(lower(${search}) in lower(concat_ws(' ',b.number,b.snapshot#>>'{buyer,name}',b.snapshot#>>'{buyer,phone}',b.snapshot#>>'{buyer,code}',b.total::numeric/100)))>0)
 order by b.id desc limit 100`)
        ).rows
      : [];
    const entries = history
      ? (
          await tx.execute<Entry>(
            sql`select e.id,e.operation_id as operation,e.bill_id bill,e.customer_id customer,e.amount::float8 amount,e.account,e.kind,e.created_at::text date,e.note from billing_entry e
 where ${!hidesKachha(this.s)} or e.bill_id is null or not exists(select 1 from bill b where b.id=e.bill_id and b.kind='estimate')
 order by e.created_at,e.id`,
          )
        ).rows
      : [];
    const { kachha, ...shown } = config;
    return {
      user,
      shop,
      active,
      actions,
      version,
      config: owner ? shown : { ...shown, grants: {} },
      kachhaLock:
        config.style === 'both' && kachha ? { minutes: kachha.minutes } : null,
      kachhaReport:
        owner && config.style === 'both'
          ? await this.kachhaReport()
          : undefined,
      stock,
      customers,
      documents,
      entries,
    };
  }
  // Owner only: today's kachha (estimate) and pakka (cash and GST) totals
  // in the shop's time zone, and the latest kachha actions with who did them.
  private async kachhaReport(): Promise<KachhaReport> {
    const { tx, org } = this.s;
    const today = (
      await tx.execute<{
        kachha: number;
        pakka: number;
        kachhaCount: number;
        pakkaCount: number;
      }>(
        sql`select coalesce(sum(b.total) filter(where k),0)::float8 kachha,
 coalesce(sum(b.total) filter(where p),0)::float8 pakka,
 count(*) filter(where k)::int "kachhaCount",
 count(*) filter(where p)::int "pakkaCount"
 from (select b.total,b.kind='estimate' and b.state in ('draft','held') k,
 b.kind in ('cash','gst') and b.state='final' p
 from bill b,organization o where o.id=${org}
 and b.created_at>=date_trunc('day',now(),o.timezone)) b`,
      )
    ).rows[0] ?? { kachha: 0, pakka: 0, kachhaCount: 0, pakkaCount: 0 };
    const log = (
      await tx.execute<KachhaReport['log'][number]>(
        sql`select a.created_at::text date,a.action,coalesce(p.full_name,p.email::text,'') "name",b.number,case when a.action='billing.archive' then b.reason end reason
 from audit_log a left join bill b on b.id=a.target_id
 left join app_org_member_profiles(${org}) p on p.id=a.actor_user_id
 where a.action like 'billing.%' and (a.action in ('billing.unlock','billing.kachhaCode','billing.archive') or b.kind='estimate')
 order by a.created_at desc limit 50`,
      )
    ).rows;
    return { today, log };
  }
  // ERP channel sales: the ERP copies final bills, credit notes and
  // cancellations when the shop has picked a store for billing counter sales.
  private erp(
    kind: Parameters<typeof postBillingDoc>[1],
    id: string,
    paid: Paid,
  ) {
    const { tx, org, user } = this.s;
    return postBillingDoc({ tx, org, user, role: 'billing' }, kind, id, paid);
  }
  private mode(name: string): Mode {
    const kind = this.method(name).kind;
    return kind === 'bank' ? 'wallet' : kind;
  }
  private method(name: string) {
    return (
      this.s.config.methods.find((m) => m.name === name) ??
      fail('INVALID_METHOD')
    );
  }
  private async post(
    kind: string,
    amount: number,
    account: string,
    bill?: string,
    customer?: string,
    note = '',
  ) {
    if (!amount) return;
    if (!Number.isSafeInteger(amount)) fail('INVALID_TOTAL');
    const { tx, key, org, user } = this.s;
    await tx.execute(
      sql`insert into billing_entry(id,org_id,created_by,operation_id,kind,account,amount,bill_id,customer_id,note) values(${v7()},${org},${user},${key},${kind},${account},${amount},${bill ?? null},${customer ?? null},${note})`,
    );
  }
  private async party(customer?: string) {
    if (!customer) return undefined;
    return (
      (
        await this.s.tx.execute<Party>(
          sql`select id,name,phone,gstin,address,state,code from billing_customer where id=${customer}`,
        )
      ).rows[0] ?? fail('INVALID_CUSTOMER')
    );
  }
  /**
   * Customers and suppliers from another program's party list. A party the
   * shop already has (same GSTIN, or same name and phone) is skipped, and a
   * code already in use is left off. Customers' opening balances go into the
   * khata as one entry each.
   */
  private async importParties(
    rows: Extract<BillingCommand, { action: 'importParties' }>['rows'],
  ) {
    const { tx, org, user } = this.s;
    let droppedCodes = 0,
      customers = 0,
      suppliers = 0,
      skipped = 0;
    for (const p of rows) {
      if (p.gstin && (!p.state || !p.gstin.startsWith(p.state))) {
        skipped++;
        continue;
      }
      if (p.type === 'supplier') {
        const key = normalize(p.name);
        const taken =
          p.code &&
          (
            await tx.execute(
              sql`select 1 from supplier where code=${p.code} and identity_key<>${key}`,
            )
          ).rows.length;
        const r = await tx.execute(
          sql`insert into supplier(id,org_id,created_by,name,identity_key,defaults,code) values(${v7()},${org},${user},${p.name},${key},'{}'::jsonb,${taken ? '' : p.code}) on conflict(org_id,identity_key) do nothing returning id`,
        );
        if (r.rows.length) {
          suppliers++;
          if (taken) droppedCodes++;
        } else skipped++;
        continue;
      }
      const known = (
        await tx.execute(
          sql`select 1 from billing_customer where (${p.gstin}<>'' and gstin=${p.gstin}) or (lower(name)=lower(${p.name}) and phone=${p.phone})`,
        )
      ).rows.length;
      if (known) {
        skipped++;
        continue;
      }
      const taken =
        p.code &&
        (
          await tx.execute(
            sql`select 1 from billing_customer where code=${p.code}`,
          )
        ).rows.length;
      const id = v7();
      await tx.execute(
        sql`insert into billing_customer(id,org_id,created_by,name,phone,address,state,gstin,code)values(${id},${org},${user},${p.name},${p.phone},${p.address},${p.state},${p.gstin},${taken ? '' : p.code})`,
      );
      await this.post(
        'debit',
        p.opening,
        'opening',
        undefined,
        id,
        'Opening balance',
      );
      if (taken) droppedCodes++;
      customers++;
    }
    return { id: org, customers, suppliers, skipped, droppedCodes };
  }
  /** A customer's short code is unique in the shop. */
  private async codeFree(code: string, customer?: string) {
    if (
      code &&
      (
        await this.s.tx.execute(
          sql`select 1 from billing_customer where code=${code} and id is distinct from ${customer ?? null}::uuid`,
        )
      ).rows.length
    )
      fail('DUPLICATE', 409);
  }
  private async snapshot(
    input: BillInput,
    kind: BillKind,
    mode?: string,
    preserveRates = false,
  ): Promise<Snapshot> {
    const { tx, config, owner } = this.s;
    const buyer = await this.party(input.customer);
    const tax = kind === 'gst' || kind === 'order' ? input.tax : 'none';
    const seller = config.seller,
      place = input.place || buyer?.state;
    if (
      (buyer?.gstin && !buyer.gstin.startsWith(buyer.state)) ||
      (kind === 'gst' &&
        (!seller.gstin ||
          !seller.address ||
          !seller.state ||
          !seller.gstin.startsWith(seller.state) ||
          !place ||
          !buyer?.address ||
          !buyer.state))
    )
      fail('GST_DETAILS');
    if (input.tcs || input.adjustment) this.need('override');
    if (input.fixed || input.discount || input.adjustment < 0)
      this.need('discount');
    const stock = (
      await tx.execute<RackStock & { cost: number }>(
        sql`select s.*,v.cost_paise::int cost from (${stockSql}) s join variant v on s.variant=v.id where v.id in (${sql.join(
          input.lines.map((l) => sql`${l.variant}`),
          sql`,`,
        )})`,
      )
    ).rows;
    const lines = [];
    const listRates: number[] = [];
    for (const l of input.lines) {
      const product = stock.find(
        (v) => v.variant === l.variant && v.rack === l.rack,
      );
      if (!product) return fail('INVALID_STOCK');
      const { location, sku, name, article, colour } = product;
      const code = config.taxes[l.variant] ?? config.tax;
      if (kind === 'gst' && !code) fail('GST_DETAILS');
      if (l.scan) {
        const alias = Object.hasOwn(config.aliases, l.scan)
          ? config.aliases[l.scan]
          : undefined;
        if (alias) {
          if (
            alias.variant !== l.variant ||
            alias.rate !== l.rate ||
            alias.pieces !== l.pack
          )
            fail('LABEL_MISMATCH');
        } else {
          const patterns = (config.scanPatterns ?? []) as Parameters<
            typeof scan
          >[1];
          const tag = scan(l.scan, patterns);
          const productAliases = Array.isArray(product.aliases)
            ? product.aliases.map((a) => String(a).toUpperCase())
            : [];
          const codeMatches =
            tag.code === sku.toUpperCase() || productAliases.includes(tag.code);
          const expectedTierRate =
            input.tier === 'wholesale'
              ? (config.prices[l.variant] ?? product.wholesale ?? product.rate)
              : product.rate;
          // A supplier QR linked in Catalogue was never issued by Newvora.
          // It may identify a pack, but cannot authorize its own selling price.
          const supplierCode =
            tag.code !== sku.toUpperCase() && productAliases.includes(tag.code);
          const isUnpricedScan =
            tag.rate === undefined &&
            (tag.kind === 'box' || productAliases.includes(tag.code));
          if (!codeMatches || tag.pieces !== l.pack) fail('LABEL_MISMATCH');
          if (supplierCode && tag.rate !== undefined) {
            if (tag.rate !== expectedTierRate || l.rate !== expectedTierRate)
              fail('LABEL_MISMATCH');
          } else if (isUnpricedScan) {
            if (l.rate !== expectedTierRate) this.need('override');
          } else {
            if (tag.rate !== l.rate) fail('LABEL_MISMATCH');
            if (config.strictIssuedLabels !== false) {
              const issued = await tx.execute(
                sql`select 1 from print_job j cross join lateral jsonb_array_elements(j.snapshot) p where p#>>'{p,id}'=${l.variant} and (p#>>'{p,rate}')::bigint=${l.rate} and (p->>'qtyOnLabel')::int=${tag.pieces} union all select 1 from catalogue_operation c where action='print' and payload->>'variant'=${l.variant} and (payload#>>'{job,p,rate}')::bigint=${l.rate} and (payload->>'pack')::int=${tag.pieces} limit 1`,
              );
              if (!issued.rowCount) fail('LABEL_MISMATCH');
            }
          }
        }
        if (!l.pack || l.pieces % l.pack) fail('INVALID_PACK');
      } else if (
        !preserveRates &&
        l.rate !==
          (input.tier === 'wholesale'
            ? (config.prices[l.variant] ?? product.wholesale)
            : product.rate)
      )
        this.need('override');
      if (l.off || l.discount) this.need('discount');
      const listRate = l.scan
        ? l.rate
        : input.tier === 'wholesale'
          ? (config.prices[l.variant] ?? product.wholesale ?? product.rate)
          : product.rate;
      listRates.push(listRate);
      lines.push({
        ...l,
        location,
        sku,
        name,
        article,
        colour,
        bps: code?.bps ?? 0,
        hsn: code?.hsn ?? '',
      });
    }
    const totals = quote(lines, {
      ...input,
      tax,
      trade: mode === 'trade',
      interstate: !!place && place !== seller.state,
    });
    if (
      !owner &&
      !preserveRates &&
      lines.some((l, i) => {
        const cost = stock.find((v) => v.variant === l.variant)?.cost ?? 0;
        const net = totals.lines[i]?.net ?? 0;
        const listRate = listRates[i] ?? l.rate;
        const floor = ratio(listRate * l.pieces, 10000 - config.limit, 10000);
        return (
          net + Math.min(0, totals.lines[i]?.fee ?? 0) <
          Math.max(cost * l.pieces, floor)
        );
      })
    )
      fail('OWNER_REQUIRED', 403);
    return {
      ...input,
      seller,
      buyer,
      lines,
      tax,
      mode,
      totals,
    };
  }
  /** A bill's number series: kind, Indian financial year and counter. */
  private async seriesOf(kind: BillKind, counter: string) {
    const fy = (
      await this.s.tx.execute<{ y: number }>(
        sql`select extract(year from (now() at time zone 'Asia/Kolkata')-interval '3 months')::int y`,
      )
    ).rows[0]?.y;
    if (!fy) return fail('INVALID_DATE');
    return (
      {
        estimate: 'EST',
        cash: 'CM',
        gst: 'INV',
        order: 'ORD',
        openReturn: 'OR',
        return: 'CN',
      }[kind] +
      '/' +
      String(fy).slice(-2) +
      '-' +
      String(fy + 1).slice(-2) +
      '/' +
      counter +
      '/'
    );
  }
  private async create(
    kind: BillKind,
    state: string,
    snapshot: Snapshot,
    source?: string,
    reason?: string,
    total = snapshot.totals.grand,
    websiteOrder?: string,
  ) {
    const { tx, org, user, config } = this.s;
    const series = await this.seriesOf(kind, snapshot.counter);
    const serial = (
      await tx.execute<{ n: string }>(
        sql`insert into bill_series(id,org_id,created_by,series,next_no) values(${v7()},${org},${user},${series},2) on conflict(org_id,series) do update set next_no=bill_series.next_no+1,version=bill_series.version+1,updated_at=now(),updated_by=${user} returning (next_no-1)::text n`,
      )
    ).rows[0];
    if (!serial) return problem();
    const number = series + serial.n.padStart(4, '0'),
      id = v7();
    await tx.execute(
      sql`insert into bill(id,org_id,created_by,number,kind,state,snapshot,total,customer_id,source_id,reason,website_order_id,expires_at) values(${id},${org},${user},${number},${kind},${state},${JSON.stringify(snapshot)}::jsonb,${total},${snapshot.customer ?? null},${source ?? null},${reason ?? null},${websiteOrder ?? null},case when ${state === 'held' && kind === 'estimate'} then now()+make_interval(days=>${config.holdDays}) end)`,
    );
    if (state === 'final' && ['cash', 'gst'].includes(kind)) {
      await tx.execute(
        sql`insert into usage_event(id,org_id,created_by,metric,units) values(${v7()},${org},${user},'bills',1)`,
      );
    }
    return { id, version: 1 };
  }
  // The stock trigger also checks the owner, verified capture, amounts and exact variant quantities.
  async acceptWebsite(order: string, snapshot: Snapshot, account: string) {
    const total = snapshot.totals.grand;
    const bill = await this.create(
      snapshot.tax === 'none' ? 'cash' : 'gst',
      'final',
      snapshot,
      undefined,
      undefined,
      total,
      order,
    );
    await this.post('sale', total, 'sales', bill.id);
    await this.post('receipt', -total, account, bill.id);
    return bill.id;
  }
  private async sell(
    kind: BillKind,
    snapshot: Snapshot,
    payments: Tender[],
    source?: string,
    carry = 0,
  ) {
    const held = kind === 'order';
    const state = held
      ? snapshot.mode === 'backorder'
        ? 'backorder'
        : 'held'
      : kind === 'estimate'
        ? 'draft'
        : 'final';
    const total = snapshot.totals.grand,
      customer = snapshot.customer;
    const paid = payments.reduce((v, p) => v + p.amount, carry);
    if (payments.length) this.need('receive');
    if ((kind === 'estimate' && paid) || paid > total) fail('OVERPAYMENT');
    if (held && paid && !customer) fail('CUSTOMER_REQUIRED');
    if (state === 'final' && paid < total) {
      this.need('credit');
      if (!customer) fail('CUSTOMER_REQUIRED');
    }
    const r = await this.create(kind, state, snapshot, source);
    if (state === 'final')
      await this.post('sale', total, 'sales', r.id, customer);
    if (carry) await this.post('transfer', -carry, 'transfer', r.id, customer);
    for (const p of payments)
      await this.post(
        'receipt',
        -p.amount,
        this.method(p.method).name,
        r.id,
        customer,
      );
    if (state === 'final' && (kind === 'cash' || kind === 'gst'))
      await this.erp(
        'sale',
        r.id,
        payments.map((p) => ({ mode: this.mode(p.method), amount: p.amount })),
      );
    return r;
  }
  // A customer can have a general debit, an advance, or a credit left on
  // a returned or cancelled document. Never consume a held order's deposit.
  private async balances(customer: string) {
    return (
      await this.s.tx.execute<{ id: string; due: number }>(sql`
      select coalesce(e.bill_id::text,'') id,sum(e.amount)::float8 due
      from billing_entry e left join bill b on b.id=e.bill_id
      where e.customer_id=${customer} and (b.id is null or b.state in ('final','void'))
      group by e.bill_id having sum(e.amount)<>0
      order by min(e.created_at),min(e.id::text)`)
    ).rows;
  }
  async applyCredits() {
    const { tx, key } = this.s;
    const people = await tx.execute<{ id: string }>(
      sql`select distinct customer_id id from billing_entry where operation_id=${key} and customer_id is not null`,
    );
    for (const { id } of people.rows) {
      const balances = await this.balances(id);
      const dues = balances.filter((b) => b.due > 0);
      for (const credit of balances.filter((b) => b.due < 0)) {
        for (const debt of dues) {
          const amount = Math.min(debt.due, -credit.due);
          if (!amount) continue;
          await this.post(
            'apply',
            amount,
            'transfer',
            credit.id || undefined,
            id,
          );
          await this.post(
            'apply',
            -amount,
            'transfer',
            debt.id || undefined,
            id,
          );
          credit.due += amount;
          debt.due -= amount;
          if (!credit.due) break;
        }
      }
    }
  }

  private async receive(x: Extract<BillingCommand, { action: 'receive' }>) {
    await this.party(x.customer);
    const method = this.method(x.method);
    const dues = (await this.balances(x.customer)).filter(
      (b) => b.due > 0 && (!x.bill || b.id === x.bill),
    );
    if (x.bill && !dues.length) fail('INVALID_BILL');
    const allocations = fifo(dues, x.amount, x.advance && !x.bill);
    for (const part of allocations)
      await this.post(
        'receipt',
        -part.amount,
        method.name,
        part.id || undefined,
        x.customer,
      );
    return { id: this.s.key };
  }
  private async payout(
    credit: number,
    customer?: string,
    refund?: string,
    bill?: string,
  ) {
    if (credit <= 0) {
      if (refund) fail('NOT_REFUNDABLE');
      return;
    }
    if (refund) {
      this.need('refund');
      await this.post(
        'refund',
        credit,
        this.method(refund).name,
        bill,
        customer,
      );
    } else if (!customer) fail('REFUND_REQUIRED');
  }

  private async correct(
    d: DocumentRow,
    reason: string,
    refund?: string,
    replacing = false,
  ) {
    const active = d.state === 'final';
    if (
      d.websiteOrder ||
      !['cash', 'gst', 'order', 'estimate'].includes(d.kind) ||
      !['draft', 'held', 'backorder', 'final'].includes(d.state) ||
      d.dispatch?.delivered
    )
      return problem();
    const { tx, user } = this.s;
    const prior =
      (
        await tx.execute<{ n: number }>(
          sql`select coalesce(sum(amount),0)::float8 n from billing_entry where bill_id=${d.id} and kind in ('sale','return','writeOff')`,
        )
      ).rows[0]?.n ?? 0;
    const credit = prior - d.due;
    if (active)
      await this.post(
        'cancel',
        -prior,
        'sales',
        d.id,
        d.snapshot.customer,
        reason,
      );
    if (replacing) {
      if (credit < 0 || Object.keys(d.returned).length) return problem();
      await this.post(
        'transfer',
        credit,
        'transfer',
        d.id,
        d.snapshot.customer,
      );
    } else await this.payout(credit, d.snapshot.customer, refund, d.id);
    await tx.execute(
      sql`update bill set state='void',reason=${reason},version=version+1,updated_at=now(),updated_by=${user} where id=${d.id}`,
    );
    if (active && (d.kind === 'cash' || d.kind === 'gst'))
      await this.erp(
        'void',
        d.id,
        refund && credit > 0
          ? [{ mode: this.mode(refund), amount: -credit }]
          : [],
      );
    return credit;
  }
  private async credit(
    d: DocumentRow,
    x: Extract<BillingCommand, { action: 'return' }>,
  ) {
    if (!['cash', 'gst'].includes(d.kind) || d.state !== 'final')
      return problem();
    const a = d.snapshot;
    const line = a.lines[x.index],
      value = a.totals.lines[x.index];
    if (!line || !value) return fail('INVALID_LINE');
    const old = d.returned[x.index] ?? 0;
    const returned: Record<string, number> = {
      ...d.returned,
      [x.index]: old + x.pieces,
    };
    const part = (n: number) => returnValue(n, line.pieces, old, x.pieces);
    const last = a.lines.every((l, i) => l.pieces === returned[i]);
    const amount = part(value.refundable);
    const limit =
      (
        await this.s.tx.execute<{ n: number }>(
          sql`select sum(amount)::float8 n from billing_entry where bill_id=${d.id} and kind in ('sale','return','writeOff')`,
        )
      ).rows[0]?.n ?? 0;
    const credit =
      last && !a.packing && !a.courier && !a.tcs && !a.adjustment
        ? limit
        : Math.min(
            Math.max(
              0,
              amount + (last && !a.tcs && !a.adjustment ? a.totals.round : 0),
            ),
            limit,
          );
    if (credit <= 0) return fail('RETURN_LIMIT');
    const gst = part(
      value.refundable > value.net
        ? value.refundable - value.net
        : a.tax === 'inclusive'
          ? value.net - ratio(value.net, 10000, 10000 + line.bps)
          : 0,
    );
    const igst = value.igst ? gst : 0,
      cgst = igst ? 0 : Math.floor(gst / 2),
      sgst = gst - igst - cgst;
    const base = amount - gst;
    const totals = {
      goods: part(value.net),
      subtotal: part(value.net),
      base,
      igst,
      cgst,
      sgst,
      round: credit - amount,
      grand: credit,
      lines: [
        {
          net: part(value.net),
          fee: 0,
          base,
          gross: amount,
          refundable: amount,
          igst,
          cgst,
          sgst,
        },
      ],
    };
    const note = await this.create(
      'return',
      'final',
      {
        ...a,
        lines: [{ ...line, pieces: x.pieces }],
        fixed: 0,
        packing: 0,
        courier: 0,
        adjustment: 0,
        tcs: 0,
        totals,
      },
      d.id,
      x.reason,
    );
    await this.s.tx.execute(
      sql`update bill set returned=${JSON.stringify(returned)}::jsonb,updated_by=${this.s.user},updated_at=now(),version=version+1 where id=${d.id}`,
    );
    await this.post('return', -credit, 'returns', d.id, a.customer, x.reason);
    const refunded = credit - Math.max(0, d.due);
    await this.payout(refunded, a.customer, x.refund, d.id);
    await this.erp(
      'return',
      note.id,
      x.refund && refunded > 0
        ? [{ mode: this.mode(x.refund), amount: -refunded }]
        : [],
    );
    return note;
  }
  async execute(x: Exclude<BillingCommand, { action: 'view' }>) {
    const { tx, user, org, version, config } = this.s;
    switch (x.action) {
      case 'settings': {
        if (
          (x.config.tax &&
            (!x.config.seller.state ||
              !x.config.seller.gstin.startsWith(x.config.seller.state))) ||
          x.config.methods.some((m) => (m.kind === 'upi' ? !m.upi : !!m.upi))
        )
          fail('INVALID_SETTINGS');
        const newCodes: string[] = [];
        for (const [raw, entry] of Object.entries(x.config.aliases)) {
          if (Object.hasOwn(config.aliases, raw)) {
            const old = config.aliases[raw];
            if (
              old?.variant !== entry.variant ||
              old.pieces !== entry.pieces ||
              old.rate !== entry.rate
            )
              fail('LABEL_MISMATCH');
            continue;
          }
          const tag = legacySticker(
            raw,
            x.config.scanPatterns as Parameters<typeof scan>[1],
          );
          if (!tag || !matchesSticker(tag, entry.pieces, entry.rate))
            return fail('LABEL_MISMATCH');
          newCodes.push(tag.code, raw.toUpperCase());
        }
        if (
          newCodes.length &&
          (
            await tx.execute(sql`select 1 from variant v
          where upper(v.sku) in (select jsonb_array_elements_text(${JSON.stringify(newCodes)}::jsonb))
          or exists (select from jsonb_array_elements_text(v.aliases) a(code)
            where upper(a.code) in (select jsonb_array_elements_text(${JSON.stringify(newCodes)}::jsonb))) limit 1`)
          ).rowCount
        )
          fail('LABEL_MISMATCH');
        const mapped = [
          ...Object.keys(x.config.prices),
          ...Object.keys(x.config.taxes),
          ...Object.values(x.config.aliases).map((a) => a.variant),
        ];
        if (
          mapped.length &&
          (
            await tx.execute(
              sql`select id from variant where id in (${sql.join(
                mapped.map((id) => sql`${id}`),
                sql`,`,
              )})`,
            )
          ).rowCount !== new Set(mapped).size
        )
          fail('INVALID_STOCK');

        if (x.version !== version) return problem();
        if (
          new Set(x.config.methods.map((m) => m.name.toLowerCase())).size !==
          x.config.methods.length
        )
          fail('INVALID_METHOD');
        // The kachha code is set only with its own command, never here.
        const next = { ...x.config, kachha: config.kachha };
        await tx.execute(
          sql`insert into billing_settings(id,org_id,created_by,config)values(${v7()},${org},${user},${JSON.stringify(next)}::jsonb) on conflict(org_id) do update set config=excluded.config,version=billing_settings.version+1,updated_at=now(),updated_by=${user}`,
        );
        // One book: the seller details give the shop its ERP company and
        // store. Never lets a problem there stop the settings from saving.
        await tx.execute(sql`savepoint erp_provision`);
        try {
          await provision({ tx, org, user, role: 'billing' });
          await tx.execute(sql`release savepoint erp_provision`);
        } catch (e) {
          await tx.execute(sql`rollback to savepoint erp_provision`);
          console.error('erp provision', e);
        }
        return { id: org, version: version + 1 };
      }
      case 'kachhaCode': {
        if (!this.s.owner) fail('FORBIDDEN', 403);
        // The style is saved with the settings first.
        if (config.style !== 'both') fail('STYLE_NOT_BOTH', 409);
        const salt = randomBytes(16).toString('hex');
        const next = {
          ...config,
          kachha: {
            salt,
            hash: kachhaHash(x.code, salt),
            minutes: x.minutes,
          },
        };
        // The code is not part of the settings form, so it leaves the
        // settings version alone and an open settings screen keeps its edits.
        await tx.execute(
          sql`insert into billing_settings(id,org_id,created_by,config)values(${v7()},${org},${user},${JSON.stringify(next)}::jsonb) on conflict(org_id) do update set config=excluded.config,updated_at=now(),updated_by=${user}`,
        );
        return { id: org, version };
      }
      case 'unlock': {
        const lock = config.kachha;
        if (config.style !== 'both' || !lock) fail('NO_KACHHA_CODE', 409);
        // Ten wrong codes in ten minutes stop further tries for a while.
        const tries = (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int n from audit_log where action='billing.unlockRefused' and created_at>now()-interval '10 minutes'`,
          )
        ).rows[0]?.n;
        if ((tries ?? 0) >= 10) fail('TOO_MANY_TRIES', 429);
        const ok = timingSafeEqual(
          Buffer.from(kachhaHash(x.code, lock.salt), 'hex'),
          Buffer.from(lock.hash, 'hex'),
        );
        if (!ok) {
          await tx.execute(
            sql`insert into audit_log(id,org_id,actor_user_id,actor_type,action,target_type,target_id,request_id)values(${v7()},${org},${user},'user','billing.unlockRefused','organization',${org},${v7()})`,
          );
          return { id: org, opened: false };
        }
        return { id: org, opened: true };
      }
      case 'customer': {
        if (
          !(['sell', 'estimate', 'receive'] as const).some((a) =>
            this.s.actions.includes(a),
          )
        )
          fail('FORBIDDEN', 403);
        const id = v7();
        if (x.gstin && (!x.state || !x.gstin.startsWith(x.state)))
          fail('GST_DETAILS');
        await this.codeFree(x.code);
        await tx.execute(
          sql`insert into billing_customer(id,org_id,created_by,name,phone,address,state,gstin,code)values(${id},${org},${user},${x.name},${x.phone},${x.address},${x.state},${x.gstin},${x.code})`,
        );
        return { id };
      }
      case 'customerCode': {
        if (
          !(['sell', 'estimate', 'receive'] as const).some((a) =>
            this.s.actions.includes(a),
          )
        )
          fail('FORBIDDEN', 403);
        await this.codeFree(x.code, x.customer);
        const r = await tx.execute(
          sql`update billing_customer set code=${x.code},version=version+1,updated_at=now(),updated_by=${user} where id=${x.customer} returning id`,
        );
        if (!r.rows.length) fail('INVALID_CUSTOMER');
        return { id: x.customer };
      }
      case 'importParties':
        return this.importParties(x.rows);
      case 'archive': {
        if (config.style !== 'both') fail('STYLE_NOT_BOTH', 409);
        for (const ref of x.estimates) {
          const d = (
            await tx.execute<DocumentRow>(
              sql`${docsSql} where b.id=${ref.id} for update of b`,
            )
          ).rows[0];
          if (
            !d ||
            d.version !== ref.version ||
            d.kind !== 'estimate' ||
            !['draft', 'held'].includes(d.state)
          )
            return problem();
          await this.correct(d, x.reason);
        }
        return { id: org, archived: x.estimates.length };
      }
      case 'seriesStart': {
        const series = await this.seriesOf(x.kind, x.counter);
        // Numbering only moves forward, so no number is ever issued twice.
        const result = await tx.execute<{ next: number }>(
          sql`insert into bill_series(id,org_id,created_by,series,next_no) values(${v7()},${org},${user},${series},${x.next}) on conflict(org_id,series) do update set next_no=greatest(bill_series.next_no,excluded.next_no),version=bill_series.version+1,updated_at=now(),updated_by=${user} returning next_no::int as next`,
        );
        return { id: org, series, next: result.rows[0]?.next };
      }
      case 'receive':
        return this.receive(x);
      case 'debit':
        await this.party(x.customer);
        await this.post(
          'debit',
          x.amount,
          'adjustment',
          undefined,
          x.customer,
          x.reason,
        );
        return { id: this.s.key };
      case 'save': {
        if (x.settingsVersion !== undefined && x.settingsVersion !== version)
          return problem();
        if (x.kind === 'estimate' && config.style === 'pakka')
          fail('ESTIMATES_OFF', 409);
        if (x.kind !== 'openReturn' && x.refund) fail('INVALID_METHOD');
        if (x.mode && x.kind !== 'order') fail('INVALID_MODE');
        if (x.mode === 'online' || x.mode === 'trade')
          await assertFeature(
            tx,
            x.mode === 'trade' ? 'website_trade' : 'website_retail',
          );
        const snapshot = await this.snapshot(x.input, x.kind, x.mode);
        if (x.kind === 'openReturn') {
          if (!x.reason || x.payments.length) fail('REASON_REQUIRED');
          const r = await this.create(
            x.kind,
            'final',
            snapshot,
            undefined,
            x.reason,
          );
          await this.post(
            'return',
            -snapshot.totals.grand,
            'returns',
            r.id,
            x.input.customer,
            x.reason,
          );
          await this.payout(
            snapshot.totals.grand,
            x.input.customer,
            x.refund,
            r.id,
          );
          await this.erp('openReturn', r.id, []);
          return r;
        }
        if (x.kind === 'order') this.need('hold');
        return this.sell(x.kind, snapshot, x.payments);
      }
    }
    const d = (
      await tx.execute<DocumentRow>(
        sql`${docsSql} where b.id=${x.id} for update of b`,
      )
    ).rows[0];
    if (d?.kind === 'estimate' && hidesKachha(this.s)) fail('FORBIDDEN', 403);
    if (!d || d.version !== x.version) return problem();
    const { state, kind, snapshot: a } = d;
    const response = { id: d.id, version: d.version + 1 };
    switch (x.action) {
      case 'return':
        return this.credit(d, x);
      case 'writeOff':
        if (
          !['cash', 'gst'].includes(kind) ||
          x.amount > d.due ||
          state !== 'final'
        )
          return problem();
        await this.post(
          'writeOff',
          -x.amount,
          'discount',
          d.id,
          a.customer,
          x.reason,
        );
        await tx.execute(
          sql`update bill set version=version+1,updated_at=now(),updated_by=${user} where id=${d.id}`,
        );
        return response;
      case 'void':
        await this.correct(d, x.reason, x.refund);
        return response;
      case 'replace': {
        this.need('void');
        this.need('sell');
        if (
          state !== 'final' ||
          !['cash', 'gst'].includes(kind) ||
          (a.customer && x.input.customer !== a.customer)
        )
          return problem();
        const carry = await this.correct(d, x.reason, undefined, true);
        return this.sell(
          x.kind,
          await this.snapshot(x.input, x.kind, a.mode),
          [],
          d.id,
          carry,
        );
      }
      case 'dispatch':
        if (
          state !== 'final' ||
          !['cash', 'gst'].includes(kind) ||
          d.dispatch?.delivered ||
          x.delivered !== !!d.dispatch
        )
          return problem();
        await tx.execute(
          sql`update bill set dispatch=${JSON.stringify({ carrier: x.carrier, tracking: x.tracking, delivered: x.delivered })}::jsonb,version=version+1,updated_at=now(),updated_by=${user} where id=${d.id}`,
        );
        return response;
      case 'hold':
      case 'deny':
      case 'resume': {
        if (
          kind !== 'estimate' ||
          !(x.action === 'hold'
            ? state === 'draft'
            : x.action === 'resume'
              ? ['held', 'denied'].includes(state)
              : ['draft', 'held'].includes(state))
        )
          return problem();
        const to =
          x.action === 'hold'
            ? 'held'
            : x.action === 'deny'
              ? 'denied'
              : 'draft';
        await tx.execute(
          sql`update bill set state=${to},expires_at=case when ${to === 'held'} then now()+make_interval(days=>${config.holdDays}) end,version=version+1,updated_at=now(),updated_by=${user} where id=${d.id}`,
        );
        return response;
      }
      case 'edit': {
        if (
          !['draft', 'held', 'backorder'].includes(state) ||
          (x.input.customer !== a.customer && d.due !== 0)
        )
          return problem();
        this.need(kind === 'estimate' ? 'estimate' : 'hold');
        const snapshot = await this.snapshot(x.input, kind, a.mode);
        if (snapshot.totals.grand < -d.due) fail('OVERPAYMENT');
        await tx.execute(
          sql`update bill set snapshot=${JSON.stringify(snapshot)}::jsonb,customer_id=${x.input.customer ?? null},total=${snapshot.totals.grand},version=version+1,updated_at=now(),updated_by=${user} where id=${d.id}`,
        );
        return response;
      }
      case 'confirm':
      case 'convert': {
        if (
          x.action === 'confirm'
            ? kind !== 'order' || !['held', 'backorder'].includes(state)
            : kind !== 'estimate' || !['draft', 'held'].includes(state)
        )
          return problem();
        if (x.action === 'confirm') {
          this.need('confirm');
        } else {
          this.need('convert');
          this.need(x.kind === 'order' ? 'hold' : 'sell');
        }
        const input =
          x.action === 'confirm'
            ? {
                ...a,
                tax:
                  a.tax === 'exclusive'
                    ? ('exclusive' as const)
                    : ('inclusive' as const),
              }
            : x.input;
        const snapshot = await this.snapshot(
          input,
          x.kind,
          a.mode,
          x.action === 'confirm',
        );
        if (
          a.mode === 'online' &&
          -d.due + x.payments.reduce((n, p) => n + p.amount, 0) <
            snapshot.totals.grand
        )
          fail('PAYMENT_REQUIRED');
        await tx.execute(
          sql`update bill set state='converted',version=version+1,updated_at=now(),updated_by=${user} where id=${d.id}`,
        );
        if (d.due)
          await this.post('transfer', -d.due, 'transfer', d.id, a.customer);
        return this.sell(x.kind, snapshot, x.payments, d.id, -d.due);
      }
    }
  }
}
