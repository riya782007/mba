import {
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
const common = () => ({
  id: uuid('id').primaryKey(),
  org_id: uuid('org_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  created_by: uuid('created_by'),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  updated_by: uuid('updated_by'),
  version: integer('version').notNull(),
});
export const catalogueSettings = pgTable('catalogue_settings', {
  ...common(),
  config: jsonb('config').notNull(),
}).enableRLS();
export const catalogueOperation = pgTable('catalogue_operation', {
  ...common(),
  operation_id: uuid('operation_id').notNull(),
  request_hash: text('request_hash').notNull(),
  action: text('action').notNull(),
  payload: jsonb('payload').notNull(),
  result: jsonb('result').notNull(),
}).enableRLS();
