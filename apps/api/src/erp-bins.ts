import { type ErpCommand } from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { type Ctx, lockItem, rows } from './erp-stock';

// Warehouse bins. The site's stock layers stay the record of what is on
// hand; bins only say where it sits. Stock is put away from the site's
// unbinned quantity, moved between bins, and picked back out. Sales and
// transfers reduce the site's stock without touching bins, so the report
// flags items whose bins hold more than the site has.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

const BIN_SITES = new Set([
  'warehouse',
  'distribution_center',
  'store_coco',
  'store_fofo',
  'shop_in_shop',
  'head_office',
]);

export type Bin = {
  id: string;
  code: string;
  zone: string | null;
  active: boolean;
};

async function binSite(c: Ctx, id: string) {
  const s = (
    await rows<{ kind: string; active: boolean }>(
      c.tx,
      sql`select kind,active from erp_site where id=${id}`,
    )
  )[0];
  if (!s) fail('SITE_NOT_FOUND', 404);
  if (!s.active) fail('SITE_INACTIVE');
  if (!BIN_SITES.has(s.kind)) fail('SITE_NOT_MANAGED');
  // Staff given particular sites work only there.
  if (c.role !== 'owner' && c.role !== 'admin') {
    const mine = await rows<{ site: string }>(
      c.tx,
      sql`select site_id site from erp_site_user where user_id=${c.user}`,
    );
    if (mine.length && !mine.some((m) => m.site === id))
      fail('STORE_NOT_ALLOWED', 403);
  }
}

export async function bins(c: Ctx, x: Cmd<'bins'>) {
  await binSite(c, x.site);
  return {
    bins: await rows<Bin & { pieces: string }>(
      c.tx,
      sql`select b.id,b.code,b.zone,b.active,coalesce(sum(s.qty),0)::bigint::text pieces
        from erp_bin b left join erp_bin_stock s on s.bin_id=b.id
        where b.site_id=${x.site} ${x.all ? sql`` : sql`and b.active`}
        group by b.id order by b.active desc,b.code`,
    ),
  };
}

export async function bin(c: Ctx, x: Cmd<'bin'>) {
  await binSite(c, x.site);
  if (!x.id) {
    const id = v7();
    const done = await rows<{ id: string }>(
      c.tx,
      sql`insert into erp_bin(id,org_id,created_by,site_id,code,zone,active)
        values(${id},${c.org},${c.user},${x.site},${x.code},${x.zone ?? null},${x.active})
        on conflict (org_id,site_id,code) do nothing returning id`,
    );
    if (!done.length) fail('DUPLICATE', 409);
    return { id };
  }
  const found = (
    await rows<{ code: string; site: string; held: string }>(
      c.tx,
      sql`select b.code,b.site_id site,coalesce((select sum(qty) from erp_bin_stock s where s.bin_id=b.id),0)::bigint::text held
        from erp_bin b where b.id=${x.id} for update`,
    )
  )[0];
  if (!found || found.site !== x.site) return fail('BIN_NOT_FOUND', 404);
  // The code is on shelf labels; it stays as it was first given.
  if (found.code !== x.code) fail('BIN_CODE_FIXED');
  // A bin still holding stock stays on, or its stock would be lost to view.
  if (!x.active && BigInt(found.held) > 0n) fail('BIN_NOT_EMPTY');
  await c.tx.execute(
    sql`update erp_bin set zone=${x.zone ?? null},active=${x.active} where id=${x.id}`,
  );
  return { id: x.id };
}

async function onHand(c: Ctx, site: string, item: string) {
  const r = await rows<{ qty: string }>(
    c.tx,
    sql`select coalesce(sum(qty_left),0)::bigint::text qty from erp_stock_layer where site_id=${site} and item_id=${item}`,
  );
  return BigInt(r[0]?.qty ?? '0');
}

async function binned(c: Ctx, site: string, item: string) {
  const r = await rows<{ qty: string }>(
    c.tx,
    sql`select coalesce(sum(s.qty),0)::bigint::text qty from erp_bin_stock s join erp_bin b on b.id=s.bin_id where b.site_id=${site} and s.item_id=${item}`,
  );
  return BigInt(r[0]?.qty ?? '0');
}

async function useBin(c: Ctx, id: string, site: string, receiving: boolean) {
  const b = (
    await rows<{ site: string; active: boolean }>(
      c.tx,
      sql`select site_id site,active from erp_bin where id=${id}`,
    )
  )[0];
  if (!b || b.site !== site) fail('BIN_NOT_FOUND', 404);
  // Stock can still be taken out of a switched-off bin, never put in.
  if (receiving && !b.active) fail('BIN_INACTIVE');
}

export async function binMove(c: Ctx, x: Cmd<'binMove'>) {
  await binSite(c, x.site);
  const item = (
    await rows<{ id: string }>(
      c.tx,
      sql`select id from erp_item where id=${x.item}`,
    )
  )[0];
  if (!item) fail('ITEM_NOT_FOUND', 404);
  if (x.from) await useBin(c, x.from, x.site, false);
  if (x.to) await useBin(c, x.to, x.site, true);
  await lockItem(c, x.site, x.item);
  const qty = BigInt(x.qty);
  if (x.from) {
    const left = await rows<{ qty: string }>(
      c.tx,
      sql`update erp_bin_stock set qty=qty-${x.qty},updated_at=now()
        where bin_id=${x.from} and item_id=${x.item} and qty>=${x.qty} returning qty::text`,
    );
    if (!left.length) fail('BIN_SHORT');
  } else {
    // Put away: only what the site has and no bin holds yet.
    const free =
      (await onHand(c, x.site, x.item)) - (await binned(c, x.site, x.item));
    if (free < qty) fail('NOT_ENOUGH_UNBINNED');
  }
  if (x.to)
    await c.tx.execute(
      sql`insert into erp_bin_stock(org_id,bin_id,item_id,qty)values(${c.org},${x.to},${x.item},${x.qty})
        on conflict (org_id,bin_id,item_id) do update set qty=erp_bin_stock.qty+excluded.qty,updated_at=now()`,
    );
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_bin_move(id,org_id,created_by,site_id,item_id,from_bin,to_bin,qty,note)
      values(${id},${c.org},${c.user},${x.site},${x.item},${x.from ?? null},${x.to ?? null},${x.qty},${x.note ?? null})`,
  );
  return {
    id,
    onHand: String(await onHand(c, x.site, x.item)),
    binned: String(await binned(c, x.site, x.item)),
  };
}

type StockRow = {
  item: string;
  sku: string;
  style: string;
  onHand: string;
  binned: string;
  bins: { code: string; qty: string }[] | null;
};

export async function binStock(c: Ctx, x: Cmd<'binStock'>) {
  await binSite(c, x.site);
  const like = '%' + x.q + '%';
  const list = await rows<StockRow>(
    c.tx,
    sql`with have as (
        select item_id,sum(qty_left)::bigint qty from erp_stock_layer where site_id=${x.site} group by item_id),
      held as (
        select s.item_id,sum(s.qty)::bigint qty,
          json_agg(json_build_object('code',b.code,'qty',s.qty::text) order by b.code) filter (where s.qty>0) bins
        from erp_bin_stock s join erp_bin b on b.id=s.bin_id
        where b.site_id=${x.site} and s.qty>0 group by s.item_id)
      select i.id item,i.sku,st.name style,coalesce(h.qty,0)::text "onHand",coalesce(d.qty,0)::text binned,d.bins
      from erp_item i join erp_style st on st.id=i.style_id
      left join have h on h.item_id=i.id left join held d on d.item_id=i.id
      where (coalesce(h.qty,0)>0 or coalesce(d.qty,0)>0)
        and (${x.q}='' or i.sku ilike ${like} or st.name ilike ${like})
      order by (coalesce(d.qty,0)>coalesce(h.qty,0)) desc,i.sku limit 500`,
  );
  return {
    stock: list.map((r) => {
      const have = BigInt(r.onHand),
        held = BigInt(r.binned);
      return {
        ...r,
        bins: r.bins ?? [],
        unbinned: String(have > held ? have - held : 0n),
        // Sales and transfers leave bins as they were; pick these out.
        over: held > have ? String(held - have) : null,
      };
    }),
  };
}

export async function binFind(c: Ctx, x: Cmd<'binFind'>) {
  await binSite(c, x.site);
  return {
    bins: await rows<{
      id: string;
      code: string;
      zone: string | null;
      qty: string;
    }>(
      c.tx,
      sql`select b.id,b.code,b.zone,s.qty::text qty from erp_bin_stock s join erp_bin b on b.id=s.bin_id
        where b.site_id=${x.site} and s.item_id=${x.item} and s.qty>0 order by s.qty desc,b.code`,
    ),
    onHand: String(await onHand(c, x.site, x.item)),
  };
}
