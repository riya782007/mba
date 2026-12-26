-- Billing counter sales: bills, credit notes and cancellations from the
-- billing counter also become ERP sales, returns and reversals at the store
-- the shop picks. One row per document and event; a return made without its
-- original bill is listed as skipped, since an ERP return needs the sale.
ALTER TABLE erp_channel DROP CONSTRAINT erp_channel_channel_check;
--> statement-breakpoint
ALTER TABLE erp_channel ADD CONSTRAINT erp_channel_channel_check CHECK(channel IN ('website','billing'));
--> statement-breakpoint
ALTER TABLE erp_channel_sale DROP CONSTRAINT erp_channel_sale_channel_check;
--> statement-breakpoint
ALTER TABLE erp_channel_sale ADD CONSTRAINT erp_channel_sale_channel_check CHECK(channel IN ('website','billing'));
--> statement-breakpoint
ALTER TABLE erp_channel_sale ADD COLUMN kind text NOT NULL DEFAULT 'sale' CHECK(kind IN ('sale','return','void'));
--> statement-breakpoint
ALTER TABLE erp_channel_sale ADD COLUMN detail jsonb CHECK(detail IS NULL OR jsonb_typeof(detail)='object');
--> statement-breakpoint
ALTER TABLE erp_channel_sale DROP CONSTRAINT erp_channel_sale_status_check;
--> statement-breakpoint
ALTER TABLE erp_channel_sale ADD CONSTRAINT erp_channel_sale_status_check CHECK(status IN ('posted','failed','skipped'));
--> statement-breakpoint
ALTER TABLE erp_channel_sale DROP CONSTRAINT erp_channel_sale_check1;
--> statement-breakpoint
ALTER TABLE erp_channel_sale ADD CONSTRAINT erp_channel_sale_problem_needed CHECK((status IN ('failed','skipped'))=(problem IS NOT NULL));
--> statement-breakpoint
ALTER TABLE erp_channel_sale DROP CONSTRAINT erp_channel_sale_org_id_channel_source_id_key;
--> statement-breakpoint
ALTER TABLE erp_channel_sale ADD CONSTRAINT erp_channel_sale_source UNIQUE(org_id,channel,kind,source_id);
--> statement-breakpoint
ALTER TABLE erp_bill DROP CONSTRAINT erp_bill_channel_check;
--> statement-breakpoint
ALTER TABLE erp_bill ADD CONSTRAINT erp_bill_channel_check CHECK(channel IN ('counter','website','billing'));
