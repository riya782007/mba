import { type ErpCommand } from '@mba/contracts';
import { type SQL, sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { billScope } from './erp-retail';
import { type Ctx, rows } from './erp-stock';

// The shared workspace: notes and tasks the team writes to each other, either
// general or linked to a document by its number or code. Mentioning someone,
// or giving them a task, puts the post in their inbox until they open it.
// Counter staff (managers and cashiers) don't see back-office documents, so
// they can't be sent, or read, posts about invoices, purchases or suppliers,
// and see bill posts only for stores they may use.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
type Subject = NonNullable<Cmd<'workspacePost'>['subject']>;

const BACK_OFFICE = ['invoice', 'purchase', 'vendor'];
const counter = (role: string) => role === 'manager' || role === 'member';

const LOOKUP: Record<Subject['type'], (ref: string) => SQL> = {
  bill: (ref) =>
    sql`select b.id,b.doc_no label from erp_bill b where b.doc_no=${ref}`,
  invoice: (ref) =>
    sql`select id,doc_no label from erp_sales_invoice where doc_no=${ref}`,
  purchase: (ref) =>
    sql`select id,doc_no label from erp_purchase_invoice where doc_no=${ref}`,
  style: (ref) =>
    sql`select id,code label from erp_style where code=${ref.toUpperCase()}`,
  customer: (ref) =>
    sql`select id,code label from erp_customer where code=${ref.toUpperCase()}`,
  vendor: (ref) =>
    sql`select id,code label from erp_vendor where code=${ref.toUpperCase()}`,
};

async function subject(c: Ctx, s: Subject) {
  if (counter(c.role) && BACK_OFFICE.includes(s.type))
    return fail('FORBIDDEN', 403);
  const scope = s.type === 'bill' ? sql` and ${billScope(c)}` : sql``;
  const found = await rows<{ id: string; label: string }>(
    c.tx,
    sql`${LOOKUP[s.type](s.ref)}${scope} limit 2`,
  );
  if (!found[0]) return fail('SUBJECT_NOT_FOUND', 404);
  if (found.length > 1) return fail('SUBJECT_AMBIGUOUS', 409);
  return found[0];
}

type Person = { id: string; name: string; role: string };
async function people(c: Ctx) {
  const list = await rows<{
    id: string;
    name: string | null;
    email: string;
    role: string;
  }>(
    c.tx,
    sql`select p.id,p.full_name name,p.email::text email,m.role from app_org_member_profiles(${c.org}) p join org_member m on m.user_id=p.id and m.org_id=${c.org}`,
  );
  // Colleagues see each other's name, or the first part of the email
  // address when no name is set; never the full address.
  return list
    .map((p): Person => ({
      id: p.id,
      name: p.name?.trim() || p.email.split('@')[0] || 'Team member',
      role: p.role,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// What this person may see: counter staff skip back-office documents and
// bills of other stores.
function visible(c: Ctx) {
  if (!counter(c.role)) return sql`true`;
  return sql`(p.subject_type not in ('invoice','purchase','vendor') and (p.subject_type<>'bill' or exists(select 1 from erp_bill b where b.id=p.subject_id and ${billScope(c)})))`;
}

type Row = {
  id: string;
  kind: 'note' | 'task';
  type: string;
  label: string | null;
  body: string;
  by: string;
  at: string;
  assignee: string | null;
  due: string | null;
  status: 'open' | 'done' | null;
  doneAt: string | null;
  doneBy: string | null;
  version: number;
  mentions: string[];
  unread: boolean;
};

export async function workspace(c: Ctx, x: Cmd<'workspace'>) {
  const team = await people(c);
  const filters: SQL[] = [visible(c)];
  if (x.subject) {
    const s = await subject(c, x.subject);
    filters.push(
      sql`p.subject_type=${x.subject.type} and p.subject_id=${s.id}`,
    );
  }
  if (x.filter === 'open') filters.push(sql`p.status='open'`);
  if (x.filter === 'mine')
    filters.push(
      sql`((p.assignee=${c.user} and p.status='open') or exists(select 1 from erp_post_mention m where m.post_id=p.id and m.user_id=${c.user}))`,
    );
  if (x.before) filters.push(sql`p.id<${x.before}`);
  const list = await rows<Row>(
    c.tx,
    sql`select p.id,p.kind,p.subject_type type,p.subject_label label,p.body,p.created_by "by",p.created_at at,
        p.assignee,p.due::text due,p.status,p.done_at "doneAt",p.done_by "doneBy",p.version,
        coalesce((select array_agg(m.user_id::text) from erp_post_mention m where m.post_id=p.id),'{}') mentions,
        exists(select 1 from erp_post_mention m where m.post_id=p.id and m.user_id=${c.user} and m.read_at is null) unread
      from erp_post p where ${sql.join(filters, sql` and `)} order by p.id desc limit 51`,
  );
  const unread = await unreadCount(c);
  const page = list.slice(0, 50);
  return {
    posts: page.map((p) => ({
      ...p,
      subject: p.label ? { type: p.type, label: p.label } : null,
    })),
    people: team.map((p) => ({
      ...p,
      backOffice: !counter(p.role),
    })),
    me: c.user,
    canWrite: c.role !== 'viewer',
    unread,
    next: list.length > 50 ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function workspacePost(c: Ctx, x: Cmd<'workspacePost'>) {
  if (x.kind === 'note' && (x.assignee || x.due))
    return fail('TASK_FIELDS_ON_NOTE', 422);
  const s = x.subject ? await subject(c, x.subject) : null;
  const backOffice = !!x.subject && BACK_OFFICE.includes(x.subject.type);
  const team = new Map((await people(c)).map((p) => [p.id, p]));
  const reach = [
    ...new Set([...x.mentions, ...(x.assignee ? [x.assignee] : [])]),
  ];
  for (const u of reach) {
    const p = team.get(u);
    if (!p) return fail('NOT_A_MEMBER', 422);
    if (backOffice && counter(p.role)) return fail('MENTION_CANNOT_SEE', 422);
    // A cashier limited to some stores can't open bills of the others.
    if (x.subject?.type === 'bill' && s && counter(p.role)) {
      const seen = await rows(
        c.tx,
        sql`select 1 from erp_bill b where b.id=${s.id} and ${billScope({ ...c, user: u, role: p.role })}`,
      );
      if (!seen[0]) return fail('MENTION_CANNOT_SEE', 422);
    }
  }
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_post(id,org_id,kind,subject_type,subject_id,subject_label,body,assignee,due,status,created_by,updated_by)
      values(${id},${c.org},${x.kind},${x.subject?.type ?? 'general'},${s?.id ?? null},${s?.label ?? null},${x.body},
        ${x.assignee ?? null},${x.due ?? null},${x.kind === 'task' ? 'open' : null},${c.user},${c.user})`,
  );
  // The writer's own post isn't news to them.
  for (const u of reach.filter((u) => u !== c.user))
    await c.tx.execute(
      sql`insert into erp_post_mention(org_id,post_id,user_id) values(${c.org},${id},${u})`,
    );
  return { id };
}

export async function workspaceTask(c: Ctx, x: Cmd<'workspaceTask'>) {
  const t = (
    await rows<{ kind: string; version: number }>(
      c.tx,
      sql`select p.kind,p.version from erp_post p where p.id=${x.post} and ${visible(c)} for update`,
    )
  )[0];
  if (!t || t.kind !== 'task') return fail('TASK_NOT_FOUND', 404);
  if (t.version !== x.version) return fail('VERSION_CONFLICT', 409);
  await c.tx.execute(
    sql`update erp_post set status=${x.done ? 'done' : 'open'},
      done_at=${x.done ? sql`now()` : null},done_by=${x.done ? c.user : null},
      updated_at=now(),updated_by=${c.user},version=version+1 where id=${x.post}`,
  );
  return { id: x.post, version: t.version + 1 };
}

// How many posts are waiting for this person, for the Team tab's count.
async function unreadCount(c: Ctx) {
  const r = await rows<{ n: number }>(
    c.tx,
    sql`select count(*)::int n from erp_post_mention m join erp_post p on p.id=m.post_id
      where m.user_id=${c.user} and m.read_at is null and ${visible(c)}`,
  );
  return r[0]?.n ?? 0;
}

export async function workspaceUnread(c: Ctx) {
  return { unread: await unreadCount(c) };
}

// Opening the workspace marks this person's mentions as read.
export async function workspaceSeen(c: Ctx) {
  const r = await rows<{ n: number }>(
    c.tx,
    sql`with u as (update erp_post_mention set read_at=now() where user_id=${c.user} and read_at is null returning 1)
      select count(*)::int n from u`,
  );
  return { seen: r[0]?.n ?? 0 };
}
