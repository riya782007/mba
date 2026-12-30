import type { CatalogueCommand } from '@mba/contracts';
import { queryTokens } from '@mba/pricing';
import { sql } from 'drizzle-orm';

import { type CatalogueSession } from './catalogue';
import { thumbnail } from './catalogue-media';

function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, '\\$&');
}
export async function view(
  s: CatalogueSession,
  x: Extract<CatalogueCommand, { action: 'view' }>,
) {
  const { config, version, actions, shop } = s;
  const tokens = queryTokens(x.query);
  const filters = tokens.map((group) => {
    const hay = sql`lower(concat_ws(' ',p.name,v.sku,p.article,v.colour,v.aliases::text,p.details::text))`;
    return sql`(${sql.join(
      group.map((t) =>
        t.length < 4 && /^[a-z0-9]+$/i.test(t)
          ? sql`${hay} ~* ${'\\m' + t.toLowerCase() + '\\M'}`
          : sql`${hay} like ${'%' + escapeLike(t) + '%'} escape '\\'`,
      ),
      sql` or `,
    )})`;
  });
  const racks = await s.rows(sql`select id,code from rack order by code`);
  const items = await s.rows<{
    id: string;
    photo: string | null;
  }>(sql`select v.id,p.id product,v.version,v.sku,p.name,p.article,v.pack,v.colour,v.size,v.polish,v.aliases,p.details,p.visible,p.hide_oos "hideOos",p.overrides design,v.pricing,v.photo,su.name supplier,
 case when ${actions.includes('cost')} then v.cost_paise::float8 end cost,
 coalesce((v.pricing->>'rate')::int,v.rate_paise::int) rate,
 coalesce((b.config->'prices'->>v.id::text)::float8,(v.pricing->>'wholesale')::float8) wholesale,
 coalesce((select sum((j->>'pieces')::int) from bill bo cross join lateral jsonb_array_elements(bo.snapshot->'lines') j where bo.state='backorder' and j->>'variant'=v.id::text),0)::float8 backorders,
 a.available,a.held,a.positions,c.classification,a.available+a.held physical,
 (p.visible and (not p.hide_oos or a.available>0)) shown
 from variant v join product p on p.id=v.product_id join supplier su on su.id=p.supplier_id
 left join billing_settings b on b.org_id=v.org_id
 cross join lateral (select coalesce(sum(pieces),0)::float8 available,coalesce(sum(held),0)::float8 held,max(last_move) last_move,
 coalesce(jsonb_agg(jsonb_build_object('rack',rack_id,'version',version,'available',pieces,'held',held,'physical',pieces+held) order by rack_id),'[]') positions
 from catalogue_positions where variant_id=v.id) a
 cross join lateral (select case when a.last_move is null then 'inactive' when a.last_move<=now()-make_interval(days=>${config.deadDays}) then 'dead' when a.available<=${config.lowQty} then 'low' else 'healthy' end classification)c
 where true ${x.variant ? sql`and v.id=${x.variant}` : sql.empty()} ${x.after ? sql`and v.id>${x.after}` : sql.empty()}
 ${filters.length ? sql`and ${sql.join(filters, sql` and `)}` : sql.empty()}
 ${x.status === 'visible' ? sql`and p.visible and (not p.hide_oos or a.available>0)` : x.status === 'hidden' ? sql`and (not p.visible or (p.hide_oos and a.available=0))` : x.status ? sql`and c.classification=${x.status}` : sql.empty()}
 order by v.id limit 25`);
  const next = items.length > 24 ? items[23]?.id : null;
  const methods = actions.includes('payment')
    ? ((
        await s.rows(
          sql`select config->'methods' methods from billing_settings`,
        )
      )[0]?.methods ?? [{ name: 'Cash', kind: 'cash' }])
    : [];
  const summary =
    !x.query && !x.after && !x.variant
      ? ((
          await s.rows<{
            healthy: number;
            low: number;
            dead: number;
            inactive: number;
          }>(sql`select
            count(*) filter (where c.classification='healthy')::int healthy,
            count(*) filter (where c.classification='low')::int low,
            count(*) filter (where c.classification='dead')::int dead,
            count(*) filter (where c.classification='inactive')::int inactive
            from variant v
            left join (
              select variant_id,sum(pieces) available,max(last_move) last_move
              from catalogue_positions group by variant_id
            ) a on a.variant_id=v.id
            cross join lateral (select case when a.last_move is null then 'inactive' when a.last_move<=now()-make_interval(days=>${config.deadDays}) then 'dead' when a.available<=${config.lowQty} then 'low' else 'healthy' end classification) c`)
        )[0] ?? { healthy: 0, low: 0, dead: 0, inactive: 0 })
      : undefined;
  return {
    version,
    shop,
    actions,
    racks,
    methods,
    next,
    ...(summary ? { summary } : {}),
    config: actions.includes('settings') ? config : { ...config, grants: {} },
    items: await Promise.all(
      items.slice(0, 24).map(async (i) => ({
        ...i,
        photo: i.photo ? await thumbnail(s.org, i.photo) : null,
      })),
    ),
  };
}
export async function ledger(
  s: CatalogueSession,
  x: Extract<CatalogueCommand, { action: 'ledger' }>,
) {
  if (x.export) s.need('export');
  // Filter the window's output so paging and kind/date filters never reset balances.
  const rows = await s.rows(sql`with movement as (
 select m.ordinal::float8 seq,m.created_at at time zone 'Asia/Kolkata' as local_time,m.created_at::text as date,m.kind,m.sku,m.delta,r.code,p.name,
 coalesce(m.bill_id,l.purchase_id,m.operation_id) source,o.payload->>'reason' reason,
 sum(m.delta) over(partition by p.id order by m.ordinal)::float8 as balance,
 sum(m.delta) over(partition by m.variant_id,m.rack_id order by m.ordinal)::float8 as available,
 m.rack_id,m.variant_id
 from catalogue_stream m join variant v on m.variant_id=v.id join product p on v.product_id=p.id join rack r on r.id=m.rack_id
 left join catalogue_operation o on o.id=m.operation_id left join purchase_line l on l.id=m.line_id
 where (${x.product ?? null}::uuid is null or p.id=${x.product ?? null}::uuid)
 )
 select * from movement where (${x.variant ?? null}::uuid is null or variant_id=${x.variant ?? null}::uuid)
 and (${x.rack ?? null}::uuid is null or rack_id=${x.rack ?? null}::uuid)
 and (${x.kind ?? ''}='' or kind=${x.kind ?? ''})
 and (${x.before ?? null}::bigint is null or seq<${x.before ?? null}::bigint)
 and (${x.from ?? null}::date is null or local_time>=${x.from ?? null}::date)
 and (${x.to ?? null}::date is null or local_time<${x.to ?? null}::date+1)
 order by seq desc limit ${x.export ? 5000 : 50}`);
  return { rows };
}
