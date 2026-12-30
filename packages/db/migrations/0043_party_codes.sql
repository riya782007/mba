-- Short codes for customers and suppliers (docs/plans/BILLING-STYLES.md,
-- step 3). Shops that keep names off the counter screen and off estimates
-- type and print a short code such as "RK7" instead. A code is unique per
-- shop and may be left empty.
ALTER TABLE billing_customer ADD COLUMN code text NOT NULL DEFAULT ''
  CHECK(code ~ '^[A-Z0-9-]{0,12}$');
--> statement-breakpoint
CREATE UNIQUE INDEX customer_code ON billing_customer(org_id,code) WHERE code<>'';
--> statement-breakpoint
-- Suppliers carry the same kind of short code, typed on the purchase screen
-- in place of the supplier's name.
ALTER TABLE supplier ADD COLUMN code text NOT NULL DEFAULT ''
  CHECK(code ~ '^[A-Z0-9-]{0,12}$');
--> statement-breakpoint
CREATE UNIQUE INDEX supplier_code ON supplier(org_id,code) WHERE code<>'';
--> statement-breakpoint
-- The app may change only the code (and its row's bookkeeping) on either
-- table, and may add suppliers when a shop moves in from other software.
GRANT UPDATE(code,version,updated_at,updated_by) ON billing_customer TO mba_app;
--> statement-breakpoint
GRANT UPDATE(code,version,updated_at,updated_by) ON supplier TO mba_app;
--> statement-breakpoint
GRANT INSERT ON supplier TO mba_app;
