-- ERP E16: stock count (physical stock audit). One document per count at one
-- store or warehouse, with a line per item counted (and, for a full count,
-- per item the books held but nobody counted). Shortages leave at FIFO cost
-- (stock movement doc_type 'adjustment'); an excess comes in as a FIFO layer
-- (source_type 'adjustment'). Finance posts the difference against Stock
-- shortage and damage: Dr shortage, Cr Inventory, and the reverse for excess.
-- Runs after 0021 (franchise sales, PR #31), which this branch builds on.
CREATE TABLE erp_stock_count (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  site_id uuid NOT NULL,
  on_date date NOT NULL,
  full_count boolean NOT NULL,
  note text CHECK(char_length(note)<=200),
  lines int NOT NULL CHECK(lines>0),
  short_qty bigint NOT NULL CHECK(short_qty>=0),
  short_value bigint NOT NULL CHECK(short_value>=0),
  excess_qty bigint NOT NULL CHECK(excess_qty>=0),
  excess_value bigint NOT NULL CHECK(excess_value>=0),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_stock_count_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  count_id uuid NOT NULL,
  line_no int NOT NULL CHECK(line_no>0),
  item_id uuid NOT NULL,
  book_qty bigint NOT NULL,
  counted_qty bigint NOT NULL CHECK(counted_qty>=0),
  diff_qty bigint NOT NULL CHECK(diff_qty=counted_qty-book_qty),
  value bigint NOT NULL CHECK(sign(value)=sign(diff_qty) OR value=0),
  UNIQUE(org_id,count_id,line_no),
  UNIQUE(org_id,count_id,item_id),
  FOREIGN KEY(org_id,count_id) REFERENCES erp_stock_count(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id)
);
--> statement-breakpoint
ALTER TABLE erp_stock_count ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_stock_count FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_stock_count USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
ALTER TABLE erp_stock_count_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_stock_count_line FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_stock_count_line USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_stock_count, erp_stock_count_line FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_stock_count, erp_stock_count_line TO mba_app;
--> statement-breakpoint
ALTER TABLE erp_stock_layer DROP CONSTRAINT erp_stock_layer_source_type_check;
--> statement-breakpoint
ALTER TABLE erp_stock_layer ADD CONSTRAINT erp_stock_layer_source_type_check CHECK(source_type IN ('grc','transfer_in','opening','production','sale_return','adjustment'));
--> statement-breakpoint
ALTER TABLE erp_journal DROP CONSTRAINT erp_journal_source_type_check;
--> statement-breakpoint
ALTER TABLE erp_journal ADD CONSTRAINT erp_journal_source_type_check CHECK(source_type IN ('grc','transfer_out','transfer_in','purchase_invoice','payment','manual','reversal','pos_bill','petty_cash','day_end','deficit','challan','sales_invoice','sales_return','receipt','job_issue','job_receipt','job_return','job_close','debit_note','bank','year_close','voucher_sale','opening','sis_sale','stock_count'));
