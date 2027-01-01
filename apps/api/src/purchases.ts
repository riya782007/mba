import { createHash, randomBytes } from 'node:crypto';

import { assertCan } from '@mba/authz';
import type { createDatabase, ScopedTransaction } from '@mba/db';
import {
  bagLabelJobs,
  billCheck,
  blankProduct,
  defaultProfile,
  type Job,
  type LabelCommand,
  labelCommand,
  layout,
  legacyLabelCopy,
  normalize,
  permissions,
  printerSig,
  profile,
  type PurchaseInput,
  purchasePrintRows,
  runBatches,
  settings,
  splitByColour,
  standard,
  validateLabelBitmapJob,
  validateLabelGeometry,
  validateLabelPrint,
} from '@mba/labels';
import { encodeLabelCost } from '@mba/pricing';
import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';
import { z } from 'zod';

import {
  ACCOUNT,
  type AccountDependencies,
  AccountGuard,
  type AccountRequest,
} from './account-routes';
import { seal, unseal } from './code-key';
import { databaseToken } from './console';
import { AccountProblem, ZodValidationPipe } from './errors';
import { assertFeature } from './plans';
import { audit, type Context, platformId, trial } from './shop';
import {
  availableReaders,
  countColours,
  lookLabel,
  photos,
  resolveVisionOrder,
  writeProduct,
} from './vision';
const fail = (code: string, status = 422): never => {
  throw new AccountProblem(status, code);
};
const conflict = () => fail('VERSION_CONFLICT', 409);
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const sku = () => randomBytes(6).toString('hex').toUpperCase();
async function scope(c: Context, org: string) {
  const { tx, user } = c;
  if (c.platform.toLowerCase() === org.toLowerCase())
    return fail('FORBIDDEN', 403);
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${org}::uuid::text,1))`,
  );
  const actor = (
    await tx.execute<{ name: string; role: string; level: string }>(
      sql`select o.name,m.role,o.ai_access_level as level from org_member m join organization o on o.id=m.org_id where m.org_id=${org} and m.user_id=${user} and o.deleted_at is null`,
    )
  ).rows[0];
  if (!actor) return fail('FORBIDDEN', 403);
  assertCan({ platformAdmin: false, role: actor.role }, 'access');
  await trial(c, org);
  await assertFeature(tx, 'ai_labels');
  const record = (
    await tx.execute<{ version: number; config: unknown }>(
      sql`select version,config from label_settings`,
    )
  ).rows[0];
  const config = record ? settings.strip().parse(record.config) : standard;
  const key = z
    .object({ key: z.string().optional() })
    .parse(record?.config ?? {}).key;
  const can = permissions(
    actor.role === 'owner',
    config.grants[actor.role as keyof typeof config.grants] ?? [],
  );
  if (!Object.values(can).some(Boolean)) return fail('FORBIDDEN', 403);
  return {
    ...c,
    org,
    can,
    config,
    key,
    version: record?.version ?? 0,
    ...actor,
  };
}
export type Shop = Awaited<ReturnType<typeof scope>>;
export function reprintOffset(
  job: { state: string; confirmed: number; sent: number; total: number },
  recovered?: number,
): number | null {
  if (job.state === 'done') return recovered === undefined ? 0 : null;
  if (job.state !== 'stopped') return null;
  const uncertain = job.sent - job.confirmed;
  // Require an explicit count, including zero, if paper may have come out.
  if (uncertain && recovered === undefined) return null;
  const extra = recovered ?? 0;
  if (
    !Number.isSafeInteger(extra) ||
    extra < 0 ||
    extra > uncertain ||
    job.confirmed + extra >= job.total
  )
    return null;
  return job.confirmed + extra;
}
/** Skip confirmed and physically recovered copies, preserving line order. */
export function remainingJobs(snapshot: Job[], from: number): Job[] {
  const out: Job[] = [];
  let skip = Math.max(0, from);
  for (const j of snapshot) {
    if (skip >= j.copies) {
      skip -= j.copies;
      continue;
    }
    out.push({ ...j, copies: j.copies - skip });
    skip = 0;
  }
  return out;
}
function allowed(s: Shop, x: LabelCommand) {
  const { can } = s;
  switch (x.action) {
    case 'view':
      return true;
    case 'supplierArticle':
      return can.save || can.read;
    case 'settings':
    case 'probe':
    case 'keep':
      return can.owner;
    case 'save':
      return can.save && ((!x.input.photo && !x.draft) || can.read);
    case 'draft':
    case 'read':
    case 'upload':
    case 'photo':
      return can.read;
    case 'look':
      return can.read && can.design;
    case 'write':
    case 'colours':
      return can.read;
    case 'codes':
    case 'handoff':
    case 'takeBack':
      return can.save;
    case 'counting':
    case 'counted':
      return can.print;
    case 'printer':
    case 'rack':
    case 'supplierCode':
      return can.design;
    default:
      return can.print;
  }
}
async function device(tx: ScopedTransaction, counter: string) {
  const row = (
    await tx.execute<{
      profile: unknown;
      version: number;
      verified: string | null;
    }>(sql`select * from counter_printer where counter=${counter}`)
  ).rows[0];
  return {
    profile: row ? profile.parse(row.profile) : defaultProfile,
    version: row?.version ?? 0,
    verified: row?.verified,
  };
}
async function view(s: Shop, x: Extract<LabelCommand, { action: 'view' }>) {
  const { can, config, version, tx, user, name } = s;
  const options = availableReaders();
  const active =
    !config.consent || config.externalProcessing
      ? options
      : resolveVisionOrder();
  const racks = (
    await tx.execute(sql`select code from rack order by code limit 500`)
  ).rows;
  const suppliers =
    can.read || can.save
      ? (
          await tx.execute(
            sql`select name,defaults,code from supplier order by updated_at desc limit 200`,
          )
        ).rows
      : [];
  const stock =
    can.save || can.read
      ? (
          await tx.execute(
            sql`select v.sku,p.name,p.article,p.unit,v.colour,v.pack,u.name supplier,r.code as rack,s.pieces::float8 pieces from stock s join variant v on v.id=s.variant_id and v.org_id=s.org_id join product p on p.id=v.product_id and p.org_id=s.org_id join supplier u on u.id=p.supplier_id and u.org_id=s.org_id join rack r on r.id=s.rack_id and r.org_id=s.org_id order by s.updated_at desc limit 100`,
          )
        ).rows
      : [];
  const jobs = can.print
    ? (
        await tx.execute(
          sql`select id,version,state,total,confirmed,sent,snapshot from print_job where counter=${x.counter} and (${x.before ?? null}::uuid is null or id<${x.before ?? null}::uuid) order by id desc limit 20`,
        )
      ).rows
    : [];
  const draft = can.read
    ? (
        await tx.execute(
          sql`select id,version,payload from purchase_draft where created_by=${user} and not closed and not payload ? 'handoff' order by updated_at desc limit 1`,
        )
      ).rows[0]
    : undefined;
  const printer = await device(tx, x.counter);
  const verified =
    printer.verified === digest(printerSig(layout(name, printer.profile)));
  return {
    version,
    can,
    shop: name,
    margin: can.read || can.save ? config.margin : null,
    terms: can.read || can.save ? (config.terms ?? {}) : {},
    itemCodes: can.save ? (config.itemCodes ?? {}) : {},
    // A photo per purchase row goes to the catalogue, so only for those who may edit it.
    photos: can.save && (await catalogueEditor(s)),
    ...(can.owner ? { online: await onlineChannels(s) } : {}),
    ...(can.read
      ? {
          reader: !active.length
            ? 'off'
            : s.level !== 'full' || !config.consent
              ? 'consent'
              : 'configured',
        }
      : {}),
    ...(can.owner
      ? {
          config,
          coded: !!s.key,
          renewConsent:
            config.consent &&
            !config.externalProcessing &&
            options.some((p) => p !== 'bedrock'),
        }
      : {}),
    racks,
    suppliers,
    stock,
    jobs,
    draft,
    device: { ...printer, verified },
  };
}
/**
 * Where the owner can list a bill's items straight from Purchase: each channel
 * the shop's plan includes and its website has switched on. auto: new items
 * already go on the shop website by themselves.
 */
async function onlineChannels(s: Shop) {
  const plan = new Set(
    (
      await s.tx.execute<{ feature: string }>(
        sql`select feature from shop_entitlement where feature in ('website_retail','website_trade') and revoked_at is null and starts_at<=now() and ends_at>now()`,
      )
    ).rows.map((r) => r.feature),
  );
  if (!plan.size) return undefined;
  const site = (
    await s.tx.execute<{ retail: boolean; trade: boolean; auto: boolean }>(
      sql`select retail,trade,coalesce((theme->>'autoList')::boolean,false) auto from website`,
    )
  ).rows[0];
  return {
    ready: !!site,
    retail: !!site?.retail && plan.has('website_retail'),
    trade: !!site?.trade && plan.has('website_trade'),
    auto: !!site?.auto,
  };
}
/** The shop has the Stock plan and this person may edit catalogue items. */
async function catalogueEditor(s: Shop) {
  return !!(
    await s.tx.execute(
      sql`select 1 from shop_entitlement e where e.feature='catalogue_stock' and e.revoked_at is null and e.starts_at<=now() and e.ends_at>now()
        and (${s.role}='owner' or exists(select 1 from catalogue_settings c where (c.config->'grants'->${s.role}) ? 'read' and (c.config->'grants'->${s.role}) ? 'edit'))`,
    )
  ).rows.length;
}
type Handoff = {
  handoff: { state: string; counter: string; at: string };
  input: PurchaseInput;
};
/**
 * Bills waiting to be counted at this counter: items and quantities only.
 * No supplier, bill number, cost, amount or price reaches the counter staff.
 */
async function counting(s: Shop, counter: string) {
  const rows = (
    await s.tx.execute<{ id: string; payload: Handoff }>(
      sql`select id,payload from purchase_draft where payload ? 'handoff' and payload->'handoff'->>'state'='waiting' and payload->'handoff'->>'counter'=${counter} and not closed order by created_at limit 20`,
    )
  ).rows;
  return {
    bills: rows.map((r) => ({
      id: r.id,
      at: r.payload.handoff.at,
      lines: r.payload.input.lines.map((l, line) => ({
        line,
        name: l.name,
        article: l.article,
        colour: l.colour,
        quantity: l.quantity,
        unit: l.unit,
        ...(l.pack ? { pack: l.pack } : {}),
      })),
    })),
  };
}
/**
 * Staff finished counting: their colour split is applied to the owner's
 * priced bill, which is then saved and queued for printing at this counter.
 * Staff can change colours and counts within a line, never prices.
 */
async function counted(
  s: Shop,
  x: Extract<LabelCommand, { action: 'counted' }>,
) {
  const row = (
    await s.tx.execute<{ payload: Handoff; sender: string }>(
      sql`select payload,created_by::text sender from purchase_draft where id=${x.id} and payload ? 'handoff' and payload->'handoff'->>'state'='waiting' and not closed for update`,
    )
  ).rows[0];
  if (!row || row.payload.handoff.counter !== x.counter)
    return fail('NOT_FOUND', 404);
  const input = row.payload.input;
  const bySplit = new Map(x.splits.map((p) => [p.line, p.colours]));
  if (bySplit.size !== x.splits.length) return fail('INVALID_INPUT');
  const lines: PurchaseInput['lines'] = [];
  for (const [i, l] of input.lines.entries()) {
    const colours = bySplit.get(i);
    if (!colours) {
      lines.push(l);
      continue;
    }
    const split = splitByColour(l, colours);
    if (!split) return fail('COUNT_MISMATCH');
    lines.push(...split);
  }
  if ([...bySplit.keys()].some((i) => i >= input.lines.length))
    return fail('INVALID_INPUT');
  if (lines.length > 250) return fail('BATCH_TOO_LARGE');
  // The purchase is the owner's: they priced and sent this exact bill. It is
  // recorded as theirs (the database still checks they may save bills), with
  // the counting staff member kept on the handoff and in the audit log.
  await s.tx.execute(sql`select set_config('app.user_id',${row.sender},true)`);
  let receipt: { pieces?: number; stickers?: number };
  try {
    receipt = (await save(
      { ...s, user: row.sender },
      {
        action: 'save',
        version: x.version,
        counter: x.counter,
        input: { ...input, lines },
      },
    )) as { pieces?: number; stickers?: number };
  } finally {
    await s.tx.execute(sql`select set_config('app.user_id',${s.user},true)`);
  }
  await s.tx.execute(
    sql`update purchase_draft set payload=jsonb_set(jsonb_set(payload,'{handoff,state}','"counted"'),'{handoff,countedBy}',to_jsonb(${s.user}::text)),version=version+1,updated_at=now(),updated_by=${s.user} where id=${x.id}`,
  );
  // The receipt carries money; the counter only needs what to print.
  return { pieces: receipt.pieces ?? 0, stickers: receipt.stickers ?? 0 };
}
/** Codes already given to a supplier's numbers, by normalized supplier number. */
async function knownCodes(s: Shop, supplier: string, articles: string[]) {
  const keys = [...new Set(articles.map((a) => 'explicit:' + normalize(a)))];
  if (!keys.length) return new Map<string, string>();
  const rows = (
    await s.tx.execute<{ key: string; article: string }>(
      sql`select p.identity_key key,p.article from product p join supplier u on u.id=p.supplier_id and u.org_id=p.org_id where u.identity_key=${normalize(supplier)} and p.identity_key=any(${sql.param(keys)}::text[])`,
    )
  ).rows;
  return new Map(rows.map((r) => [r.key.slice('explicit:'.length), r.article]));
}
/**
 * Own codes (Yogendra): which of this bill's supplier numbers already have a
 * code, and the next free number after the highest code for each prefix in
 * the whole catalogue, so a code is never given twice.
 */
async function codes(s: Shop, x: Extract<LabelCommand, { action: 'codes' }>) {
  const known = await knownCodes(s, x.supplier, x.articles);
  const next: Record<string, number> = {};
  for (const prefix of new Set(x.prefixes)) {
    const top = (
      await s.tx.execute<{ n: number }>(
        sql`select coalesce(max((regexp_match(upper(article),'^'||${prefix}||'([0-9]{1,6})$'))[1]::int),0)::int n from product where upper(article) like ${prefix + '%'}`,
      )
    ).rows[0];
    next[prefix] = (top?.n ?? 0) + 1;
  }
  return { known: Object.fromEntries(known), next };
}
async function save(s: Shop, x: Extract<LabelCommand, { action: 'save' }>) {
  if (x.version !== s.version) return conflict();
  let checked;
  try {
    checked = billCheck(x.input, s.config.margin);
  } catch (e) {
    return fail(e instanceof RangeError ? e.message : 'INVALID_INPUT');
  }
  if (checked.mismatch) return fail('BILL_MISMATCH');
  if (checked.stickers > 5000) return fail('BATCH_TOO_LARGE');
  const { supplier, bill } = x.input;
  const codeKey = s.key ? unseal(s.org, s.key) : undefined;
  const lines = checked.lines.map((l, i) => {
    const nameKey = normalize(l.name),
      colourKey = normalize(l.colour);
    return {
      ...l,
      nameKey,
      colourKey,
      identity:
        l.supplierArticle || l.article
          ? 'explicit:' + normalize(l.supplierArticle || l.article)
          : JSON.stringify([nameKey, colourKey, l.cost]),
      original: {
        ...x.input.lines[i],
        allocation: l.allocation,
        calculated: l.calculated,
      },
      costCode: codeKey
        ? encodeLabelCost(l.unitCost, codeKey, s.config.codeIn)
        : '',
      id: v7(),
      variantId: v7(),
      productId: v7(),
      movementId: v7(),
      stockId: v7(),
      sku: sku(),
    };
  });
  // A supplier number bought before keeps the code already printed for it,
  // whatever code the draft proposed, so shelves and scanners stay right.
  const known = await knownCodes(
    s,
    supplier,
    lines.flatMap((l) => (l.supplierArticle ? [l.supplierArticle] : [])),
  );
  for (const l of lines)
    if (l.supplierArticle) {
      const kept = known.get(normalize(l.supplierArticle));
      if (kept) l.article = kept;
    }
  const payload = {
    ...x.input,
    ...checked,
    lines,
    id: v7(),
    billKey: normalize(bill),
    supplierKey: normalize(supplier),
    supplierId: v7(),
    job: v7(),
    outbox: v7(),
    series: v7(),
    counter: x.counter,
    version: x.version,
    draft: x.draft,
    draftVersion: x.draftVersion,
  };
  try {
    const receipt = (
      await s.tx.execute(
        sql`select record_purchase_with_labels(${s.org},${JSON.stringify(payload)}::jsonb) as receipt`,
      )
    ).rows[0]?.receipt;
    await s.tx.execute(
      sql`insert into usage_event(id,org_id,created_by,metric,units)values(${v7()},${s.org},${s.user},'stickers',${checked.stickers})`,
    );
    // Where each bill row landed in the catalogue, in row order, so the
    // worksheet can attach the photo taken for that row.
    const id = (receipt as { id?: string } | undefined)?.id;
    const placed = id
      ? (
          await s.tx.execute<{
            line: string;
            variant: string;
            version: number;
            product: string;
          }>(
            sql`select l.id::text line,v.id::text variant,v.version,v.product_id::text product from purchase_line l join variant v on v.id=l.variant_id where l.purchase_id=${id}`,
          )
        ).rows
      : [];
    const at = new Map(placed.map((p) => [p.line, p]));
    return {
      ...(receipt as object),
      lines: lines.map((l) => {
        const p = at.get(l.id);
        return p
          ? {
              variant: p.variant,
              version: Number(p.version),
              product: p.product,
            }
          : null;
      }),
    };
  } catch (err) {
    const message =
      err instanceof Error && err.cause instanceof Error
        ? err.cause.message
        : err instanceof Error
          ? err.message
          : '';
    if (message === 'OWNER_SETTLES') return fail(message, 403);
    if (['DUPLICATE_BILL', 'VERSION_CONFLICT'].includes(message))
      return fail(message, 409);
    if (
      [
        'INVALID_RACK',
        'INVALID_PHOTO',
        'ARTICLE_CONFLICT',
        'INVALID_CONVERSION',
        'BATCH_TOO_LARGE',
        'INVALID_TOTAL',
      ].includes(message)
    )
      return fail(message);
    throw err;
  }
}
async function local(s: Shop, x: LabelCommand) {
  const { tx, user, org } = s;
  switch (x.action) {
    case 'settings': {
      if (x.version !== s.version) return conflict();
      if (x.key && new Set(x.key).size !== 10) return fail('INVALID_KEY');
      const config = { ...x.config, key: x.key ? seal(org, x.key) : s.key };
      await tx.execute(
        sql`insert into label_settings(id,org_id,created_by,config)values(${v7()},${org},${user},${JSON.stringify(config)}::jsonb) on conflict(org_id) do update set config=excluded.config,version=label_settings.version+1,updated_by=${user},updated_at=now()`,
      );
      break;
    }
    case 'printer': {
      const d = await device(tx, x.counter);
      if (x.version !== d.version) return conflict();
      try {
        validateLabelGeometry(layout(s.name, x.profile));
      } catch {
        return fail('INVALID_LABEL');
      }
      if (
        (
          await tx.execute(
            sql`select 1 from print_job where counter=${x.counter} and state='sending'`,
          )
        ).rowCount
      )
        return conflict();
      await tx.execute(
        sql`insert into counter_printer(id,org_id,created_by,counter,profile)values(${v7()},${org},${user},${x.counter},${JSON.stringify(x.profile)}::jsonb) on conflict(org_id,counter) do update set profile=excluded.profile,verified=null,version=counter_printer.version+1,updated_by=${user},updated_at=now()`,
      );
      break;
    }
    case 'rack':
      await tx.execute(
        sql`insert into rack(id,org_id,created_by,code)values(${v7()},${org},${user},${x.code}) on conflict do nothing`,
      );
      break;
    case 'handoff': {
      // The bill must be right before staff count it; it is checked again on save.
      try {
        if (billCheck(x.input, s.config.margin).mismatch)
          return fail('BILL_MISMATCH');
      } catch (e) {
        return fail(e instanceof RangeError ? e.message : 'INVALID_INPUT');
      }
      const payload = JSON.stringify({
        handoff: {
          state: 'waiting',
          counter: x.counter,
          at: new Date().toISOString(),
        },
        input: x.input,
        ...(x.sheet ? { sheet: x.sheet } : {}),
      });
      // The owner's open draft becomes the handoff, so it stops showing as a
      // bill to resume.
      if (x.draft) {
        const taken = await tx.execute(
          sql`update purchase_draft set payload=${payload}::jsonb,version=version+1,updated_at=now(),updated_by=${user} where id=${x.draft} and created_by=${user} and not (payload ? 'handoff') and not closed returning id`,
        );
        if (taken.rows.length) return { id: x.draft };
      }
      const id = v7();
      await tx.execute(
        sql`insert into purchase_draft(id,org_id,created_by,payload,closed)values(${id},${org},${user},${payload}::jsonb,false)`,
      );
      return { id };
    }
    case 'takeBack': {
      const r = await tx.execute(
        sql`update purchase_draft set payload=jsonb_set(payload,'{handoff,state}','"taken back"'),version=version+1,updated_at=now(),updated_by=${user} where id=${x.id} and created_by=${user} and payload->'handoff'->>'state'='waiting' and not closed returning payload->'input' as input,payload->'sheet' as sheet`,
      );
      const row = r.rows[0] as { input?: unknown; sheet?: unknown } | undefined;
      if (!row?.input) return fail('NOT_FOUND', 404);
      return { input: row.input, ...(row.sheet ? { sheet: row.sheet } : {}) };
    }
    case 'counted':
      return counted(s, x);
    case 'supplierCode': {
      const key = normalize(x.supplier);
      if (
        x.code &&
        (
          await tx.execute(
            sql`select 1 from supplier where code=${x.code} and identity_key<>${key}`,
          )
        ).rows.length
      )
        return fail('DUPLICATE', 409);
      const r = await tx.execute(
        sql`update supplier set code=${x.code},version=version+1,updated_at=now(),updated_by=${user} where identity_key=${key} returning id`,
      );
      if (!r.rows.length) return fail('INVALID_INPUT');
      break;
    }
    case 'draft': {
      const id = x.id ?? v7(),
        payload = JSON.stringify(x.payload);
      if (payload.length > 180000) return fail('INVALID_INPUT');
      if (x.id) {
        if (
          !(
            await tx.execute(
              sql`update purchase_draft set payload=${payload}::jsonb,version=version+1,updated_at=now(),updated_by=${user} where created_by=${user} and id=${id} and version=${x.version} and not closed`,
            )
          ).rowCount
        )
          return conflict();
      } else
        await tx.execute(
          sql`insert into purchase_draft(id,org_id,created_by,payload,closed)values(${id},${org},${user},${payload}::jsonb,false)`,
        );
      return { id, version: x.id ? x.version + 1 : 1 };
    }
    case 'save':
      return save(s, x);
    case 'quick':
    case 'reprint': {
      let jobs: Job[];
      if (x.action === 'reprint') {
        const old = (
          await tx.execute<{
            snapshot: Job[];
            state: string;
            confirmed: number;
            sent: number;
            total: number;
          }>(
            sql`select snapshot,state,confirmed,sent,total from print_job where id=${x.id} and state in ('stopped','done')`,
          )
        ).rows[0];
        if (!old) return conflict();
        const offset = reprintOffset(old, x.recovered);
        if (offset === null) return fail('INVALID_LABEL');
        if (x.rowStart !== undefined) {
          if (old.state !== 'done') return fail('INVALID_LABEL');
          jobs =
            purchasePrintRows(old.snapshot).find((g) => g.first === x.rowStart)
              ?.runs ?? [];
        } else jobs = remainingJobs(old.snapshot, offset);
        if (!jobs.length) return conflict();
      } else {
        const p = {
          ...blankProduct(),
          id: v7(),
          item: x.item,
          style: x.detail,
          code: sku(),
          rate: x.rate,
        };
        if (x.kind === 'quick' && !x.rate) return fail('INVALID_PRICE');
        let item = x.item;
        if (x.kind === 'rack') {
          const saved = (
            await tx.execute<{ code: string }>(
              sql`select code from rack where code=${x.item} limit 1`,
            )
          ).rows[0];
          if (!saved) return fail('INVALID_RACK');
          item = saved.code;
          p.item = saved.code;
          p.rate = 0;
          p.style = '';
        }
        if (x.kind === 'carton' && x.copies > 999) return fail('INVALID_LABEL');
        try {
          jobs =
            x.kind === 'legacy'
              ? [{ ...legacyLabelCopy(x.source, p), copies: x.copies }]
              : x.kind === 'bag'
                ? bagLabelJobs(
                    {
                      no: x.detail,
                      id: p.id,
                      status: 'final',
                      party_name: x.item,
                      by_staff: user,
                    },
                    x.copies,
                  )
                : x.kind === 'carton'
                  ? // Each carton gets its own sticker numbered 1/3, 2/3, 3/3.
                    Array.from({ length: x.copies }, (_, i) => ({
                      p,
                      qtyOnLabel: x.pack,
                      copies: 1,
                      line: i + 1 + '/' + x.copies,
                      tag: 'CARTON|' + item + '|' + (i + 1) + '/' + x.copies,
                    }))
                  : [
                      {
                        p,
                        qtyOnLabel: x.kind === 'rack' ? 1 : x.pack,
                        copies: x.copies,
                        ...(x.kind === 'rack' ? { tag: 'RJLOC|' + item } : {}),
                      },
                    ];
        } catch {
          return fail('INVALID_LABEL');
        }
      }
      const total = jobs.reduce((n, j) => n + j.copies, 0);
      await tx.execute(
        sql`insert into print_job(id,org_id,created_by,counter,snapshot,total,state,confirmed,sent)values(${v7()},${org},${user},${x.counter},${JSON.stringify(jobs)}::jsonb,${total},'ready',0,0)`,
      );
      break;
    }
    case 'claim':
    case 'confirm':
    case 'stop': {
      const job = (
        await tx.execute<{
          state: string;
          counter: string;
          confirmed: number;
          sent: number;
          total: number;
          snapshot: Job[];
        }>(
          sql`select * from print_job where id=${x.id} and version=${x.version}`,
        )
      ).rows[0];
      if (!job || !['ready', 'sending'].includes(job.state)) return conflict();
      const d = await device(tx, job.counter),
        cfg = layout(s.name, d.profile),
        signature = digest(printerSig(cfg));
      if (x.action === 'claim') {
        if (
          (x.printerVersion !== undefined && x.printerVersion !== d.version) ||
          job.state !== 'ready' ||
          (
            await tx.execute(
              sql`select 1 from print_job where counter=${job.counter} and state='sending'`,
            )
          ).rowCount
        )
          return conflict();
        try {
          validateLabelPrint(cfg, job.snapshot);
          if (cfg.output === 'qz' || cfg.transport === 'serial')
            validateLabelBitmapJob(cfg, job.snapshot);
        } catch {
          return fail('INVALID_LABEL');
        }
        const batch = runBatches(
          job.total - job.confirmed,
          cfg.cols,
          d.profile.batch,
          job.confirmed === 0,
          d.verified === signature || (job.confirmed > 0 && d.version === 0),
        )[0];
        if (!batch) return conflict();
        const to = job.confirmed + batch.to;
        await tx.execute(
          sql`update print_job set state='sending',sent=${to},version=version+1,updated_at=now(),updated_by=${user} where id=${x.id}`,
        );
        return { from: job.confirmed, to, profile: d.profile };
      }
      if (x.action === 'confirm') {
        if (job.state !== 'sending') return conflict();
        await tx.execute(
          sql`insert into counter_printer(id,org_id,created_by,counter,profile,verified) values(${v7()},${org},${user},${job.counter},${JSON.stringify(d.profile)}::jsonb,${signature}) on conflict(org_id,counter) do update set verified=excluded.verified,updated_at=now(),updated_by=${user},version=counter_printer.version+1`,
        );
      }
      await tx.execute(
        sql`update print_job set state=${x.action === 'stop' ? 'stopped' : job.sent === job.total ? 'done' : 'ready'},confirmed=${x.action === 'stop' ? job.confirmed : job.sent},version=version+1,updated_at=now(),updated_by=${user} where id=${x.id}`,
      );
      break;
    }
    default:
      return fail('AI_UNAVAILABLE', 503);
  }
  return { ok: true };
}
@Controller('me/labels')
@UseGuards(AccountGuard)
export class Purchases {
  constructor(
    @Inject(databaseToken)
    private readonly db: ReturnType<typeof createDatabase>,
    @Inject(ACCOUNT) private readonly auth: AccountDependencies,
  ) {}
  @Post(':org')
  @HttpCode(200)
  async submit(
    @Req() req: AccountRequest,
    @Param('org', new ZodValidationPipe(z.uuid())) org: string,
    @Body(new ZodValidationPipe(labelCommand)) x: LabelCommand,
  ) {
    const key = z.uuid().safeParse(req.headers['idempotency-key']);
    if (!key.success) return fail('IDEMPOTENCY_KEY_REQUIRED', 400);
    const user = (await this.auth.accounts.get(req.principal.identity.sub)).id;
    const run = <T>(work: (s: Shop) => Promise<T>) =>
      this.db.withTenant({ userId: user, orgId: org }, async (tx) => {
        const shop = await scope(
          { tx, user, platform: platformId(), request: req.id },
          org,
        );
        if (
          !allowed(shop, x) ||
          (x.action === 'write' && !(await catalogueEditor(shop)))
        )
          return fail('FORBIDDEN', 403);
        return work(shop);
      });
    if (x.action === 'look') return lookLabel(x, run);
    if (x.action === 'write') return writeProduct(x, run);
    if (x.action === 'colours') return countColours(x, run);
    const external = await photos(x, run, key.data, digest(JSON.stringify(x)));
    if (external) return external;
    return run(async (s) => {
      const { tx } = s;
      if (x.action === 'view') return view(s, x);
      if (x.action === 'codes') return codes(s, x);
      if (x.action === 'counting') return counting(s, x.counter);
      if (x.action === 'supplierArticle') {
        // Same two indexed identities as purchase approval. One recent rack
        // per variant, including an old SKU no longer in the stock preview.
        const colour = normalize(x.colour);
        const result = await tx.execute(sql`
          select v.sku,p.name,p.article,p.unit,v.colour,v.pack,u.name supplier,
            coalesce(latest.rack,'') rack, coalesce(latest.pieces,0)::float8 pieces
          from supplier u
          join product p on p.org_id=u.org_id and p.supplier_id=u.id
          join variant v on v.org_id=p.org_id and v.product_id=p.id
          left join lateral (
            select r.code rack,s.pieces from stock s join rack r on r.id=s.rack_id and r.org_id=s.org_id
            where s.org_id=v.org_id and s.variant_id=v.id
            order by s.updated_at desc,s.id limit 1
          ) latest on true
          where u.org_id=${s.org} and u.identity_key=${normalize(x.supplier)}
            and p.identity_key=${'explicit:' + normalize(x.article)}
            ${colour ? sql`and v.colour=${colour}` : sql``}
          order by v.updated_at desc,v.sku limit 4`);
        return { stock: result.rows };
      }
      const hash = digest(JSON.stringify(x));
      const prior = (
        await tx.execute(
          sql`select request_hash,response_body from idempotency_record where user_id=${user} and key=${key.data}`,
        )
      ).rows[0];
      if (prior) {
        if (prior.request_hash !== hash) return fail('IDEMPOTENCY_CONFLICT');
        if (x.action === 'claim') return conflict();
        return prior.response_body;
      }
      const result = await local(s, x);
      await tx.execute(
        sql`insert into idempotency_record(org_id,user_id,key,request_hash,response_status,response_body)values(${org},${user},${key.data},${hash},200,${JSON.stringify(result)}::jsonb)`,
      );
      await audit(
        s,
        'labels.' + x.action,
        'id' in x && x.id ? x.id : org,
        { action: x.action },
        org,
      );
      return result;
    });
  }
}
