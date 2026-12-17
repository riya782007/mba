import { type SQL, sql } from 'drizzle-orm';
import {
  char,
  check,
  customType,
  index,
  inet,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const citext = customType<{ data: string }>({ dataType: () => 'citext' });
const time = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => time('created_at').notNull().defaultNow();
const updatedAt = () => time('updated_at').notNull().defaultNow();
const currentOrg = sql`NULLIF(current_setting('app.org_id', true), '')::uuid`;
const currentUser = sql`NULLIF(current_setting('app.user_id', true), '')::uuid`;

function scopedPolicy(name: string, predicate: SQL) {
  return pgPolicy(name, {
    to: 'mba_app',
    using: predicate,
    withCheck: predicate,
  });
}

// Definer helpers execute as the migration owner, which is itself subject to FORCE RLS.
// The app role cannot assume that role. Only its narrow SQL functions can use these policies.
function definerRead(name: string) {
  return pgPolicy(name, {
    for: 'select',
    to: 'mba_migrator',
    using: sql`true`,
  });
}

export const appUser = pgTable(
  'app_user',
  {
    id: uuid('id').primaryKey(),
    cognitoSub: text('cognito_sub').notNull().unique(),
    email: citext('email').notNull().unique(),
    fullName: text('full_name'),
    locale: text('locale').notNull().default('en-IN'),
    timezone: text('timezone').notNull().default('Asia/Kolkata'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    theme: text('theme', { enum: ['dark', 'light'] })
      .notNull()
      .default('light'),
    deletionUsername: text('deletion_username'),
    deletionRetryAt: time('deletion_retry_at'),
    deletedAt: time('deleted_at'),
  },
  (table) => [
    check('user_theme_valid', sql`${table.theme} IN ('dark','light')`),
    check(
      'user_deletion_queue',
      sql`(${table.deletionUsername} IS NULL AND ${table.deletionRetryAt} IS NULL) OR (${table.deletedAt} IS NOT NULL AND ${table.deletionUsername} IS NOT NULL AND ${table.deletionRetryAt} IS NOT NULL)`,
    ),
    index('user_deletion_due')
      .on(table.deletionRetryAt)
      .where(sql`${table.deletionRetryAt} IS NOT NULL`),
    pgPolicy('user_self', {
      for: 'select',
      to: 'mba_app',
      using: sql`${table.id} = ${currentUser}`,
    }),
    pgPolicy('user_self_update', {
      for: 'update',
      to: 'mba_app',
      using: sql`${table.id} = ${currentUser} AND ${table.deletedAt} IS NULL`,
      withCheck: sql`${table.id} = ${currentUser} AND ${table.deletedAt} IS NULL`,
    }),
    pgPolicy('user_definer_insert', {
      for: 'insert',
      to: 'mba_migrator',
      withCheck: sql`true`,
    }),
    pgPolicy('user_definer_update', {
      for: 'update',
      to: 'mba_migrator',
      using: sql`true`,
      withCheck: sql`true`,
    }),
    definerRead('user_definer_read'),
  ],
).enableRLS();

const revision = () => ({
  createdAt: createdAt(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => appUser.id),
  updatedAt: updatedAt(),
  updatedBy: uuid('updated_by')
    .notNull()
    .references(() => appUser.id),
  version: integer('version').default(1).notNull(),
});

export const organization = pgTable(
  'organization',
  {
    id: uuid('id').primaryKey(),
    slug: citext('slug').notNull().unique(),
    name: text('name').notNull(),
    plan: text('plan').notNull().default('free'),
    baseCurrency: char('base_currency', { length: 3 }).notNull().default('INR'),
    timezone: text('timezone').notNull().default('Asia/Kolkata'),
    aiAccessLevel: text('ai_access_level', {
      enum: ['off', 'structure_only', 'full'],
    })
      .notNull()
      .default('full'),
    businessKind: text('business_kind', {
      enum: ['retailer', 'wholesaler', 'manufacturer', 'other'],
    }),
    city: text('city'),
    phone: text('phone'),
    suspendedAt: time('suspended_at'),
    suspendedNote: text('suspended_note'),
    ...revision(),
    deletedAt: time('deleted_at'),
  },
  (table) => [
    check(
      'organization_slug_format',
      sql`${table.slug}::text COLLATE "C" ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'`,
    ),
    check(
      'organization_name_length',
      sql`char_length(${table.name}) BETWEEN 1 AND 80`,
    ),
    check(
      'organization_currency_format',
      sql`${table.baseCurrency}::text COLLATE "C" ~ '^[A-Z]{3}$'`,
    ),
    check(
      'organization_ai_access_level',
      sql`${table.aiAccessLevel} IN ('off','structure_only','full')`,
    ),
    check('organization_version_positive', sql`${table.version} > 0`),
    scopedPolicy('organization_current', sql`${table.id} = ${currentOrg}`),
    pgPolicy('organization_memberships', {
      for: 'select',
      to: 'mba_app',
      using: sql`${currentOrg} IS NULL AND public.app_is_member(${table.id})`,
    }),
    definerRead('organization_definer_read'),
    pgPolicy('organization_definer_lock', {
      for: 'update',
      to: 'mba_migrator',
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
).enableRLS();

export const orgMember = pgTable(
  'org_member',
  {
    orgId: uuid('org_id')
      .notNull()
      .references(() => organization.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id),
    role: text('role', {
      enum: ['owner', 'admin', 'manager', 'accountant', 'member', 'viewer'],
    }).notNull(),
    ...revision(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.userId] }),
    index('org_member_user_org').on(table.userId, table.orgId),
    check(
      'org_member_role_valid',
      sql`${table.role} IN ('owner','admin','manager','accountant','member','viewer')`,
    ),
    check('org_member_version_positive', sql`${table.version} > 0`),
    scopedPolicy('member_tenant', sql`${table.orgId} = ${currentOrg}`),
    definerRead('member_definer_read'),
    pgPolicy('member_definer_delete', {
      for: 'delete',
      to: 'mba_migrator',
      using: sql`${table.userId} = ${currentUser}`,
    }),
    pgPolicy('member_own_memberships', {
      for: 'select',
      to: 'mba_app',
      using: sql`${currentOrg} IS NULL AND ${table.userId} = ${currentUser}`,
    }),
  ],
).enableRLS();

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organization.id),
    actorUserId: uuid('actor_user_id').references(() => appUser.id),
    actorType: text('actor_type', { enum: ['user', 'system', 'ai'] }).notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    ventureId: uuid('venture_id'),
    summary: jsonb('summary')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    ip: inet('ip'),
    userAgent: text('user_agent'),
    requestId: uuid('request_id').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index('audit_log_org_created').on(table.orgId, table.createdAt),
    check(
      'audit_log_actor_type',
      sql`${table.actorType} IN ('user','system','ai')`,
    ),
    pgPolicy('audit_definer_insert', {
      for: 'insert',
      to: 'mba_migrator',
      withCheck: sql`${table.actorUserId} = ${currentUser} AND ${table.action} = 'account.delete'`,
    }),
    scopedPolicy('audit_tenant', sql`${table.orgId} = ${currentOrg}`),
  ],
).enableRLS();

export const jobExecution = pgTable(
  'job_execution',
  {
    idempotencyKey: text('idempotency_key').primaryKey(),
    // Existing receipts have no recoverable org ID; tenant RLS hides those tombstones.
    orgId: uuid('org_id').references(() => organization.id),
    jobType: text('job_type').notNull().default('ping'),
    status: text('status').notNull().default('completed'),
    result: jsonb('result'),
    createdAt: createdAt(),
    completedAt: time('completed_at'),
  },
  (table) => [
    index('job_execution_org_created').on(table.orgId, table.createdAt),
    check('job_execution_new_org', sql`${table.orgId} IS NOT NULL`),
    scopedPolicy('job_tenant', sql`${table.orgId} = ${currentOrg}`),
  ],
).enableRLS();

export const idempotencyRecord = pgTable(
  'idempotency_record',
  {
    orgId: uuid('org_id')
      .notNull()
      .references(() => organization.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    responseStatus: integer('response_status').notNull(),
    responseBody: jsonb('response_body').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.userId, table.key] }),
    check(
      'idempotency_response_status',
      sql`${table.responseStatus} BETWEEN 100 AND 599`,
    ),
    scopedPolicy('idempotency_tenant', sql`${table.orgId} = ${currentOrg}`),
  ],
).enableRLS();

export const eventTypes = [
  'sign_in',
  'sign_out',
  'global_sign_out',
  'passkey_added',
  'passkey_removed',
  'step_up',
  'account_deleted',
] as const;
export const userSecurityEvent = pgTable(
  'user_security_event',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id),
    eventType: text('event_type', { enum: eventTypes }).notNull(),
    requestId: uuid('request_id').notNull(),
    ip: inet('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (table) => [
    index('security_user_time').on(table.userId, table.createdAt, table.id),
    check(
      'security_event_type_valid',
      sql`${table.eventType} IN ('sign_in','sign_out','global_sign_out','passkey_added','passkey_removed','step_up','account_deleted')`,
    ),
    scopedPolicy('security_event_self', sql`${table.userId} = ${currentUser}`),
  ],
).enableRLS();
