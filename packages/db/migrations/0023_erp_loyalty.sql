-- ERP loyalty points. The owner sets the program (points per ₹100, what a
-- point is worth, how long points last, the least a customer can use and the
-- largest share of a bill points may pay) from a date; the rule in force on a
-- bill's date applies. Points are kept in lots per customer phone and legal
-- entity, each lot at the point value it was earned at, so the books always
-- owe points left × their own value. Paying with points is a bill tender
-- ('loyalty'); finance posts earning as Dr Loyalty points cost, Cr Loyalty
-- points outstanding, and returns and expiry as the reverse.
-- Runs after 0022 (stock count).
CREATE TABLE erp_loyalty_rule (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  effective_from date NOT NULL,
  points_per_100 int NOT NULL CHECK(points_per_100 BETWEEN 0 AND 1000),
  point_value int NOT NULL CHECK(point_value BETWEEN 1 AND 100000),
  expiry_days int NOT NULL CHECK(expiry_days BETWEEN 0 AND 3650),
  min_redeem int NOT NULL CHECK(min_redeem BETWEEN 0 AND 1000000),
  max_redeem_bp int NOT NULL CHECK(max_redeem_bp BETWEEN 0 AND 10000),
  UNIQUE(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_loyalty_lot (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  phone text NOT NULL CHECK(phone ~ '^[6-9][0-9]{9}$'),
  bill_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('earn','refund')),
  earned_on date NOT NULL,
  expires_on date CHECK(expires_on IS NULL OR expires_on>=earned_on),
  points int NOT NULL CHECK(points>0),
  point_value int NOT NULL CHECK(point_value>0),
  -- What the bill earned on (paise), so a return takes back its share.
  base bigint NOT NULL DEFAULT 0 CHECK(base>=0),
  points_left int NOT NULL CHECK(points_left BETWEEN 0 AND points),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,bill_id) REFERENCES erp_bill(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_loyalty_lot_phone ON erp_loyalty_lot(org_id,phone,ou_id) WHERE points_left>0;
--> statement-breakpoint
CREATE INDEX erp_loyalty_lot_bill ON erp_loyalty_lot(org_id,bill_id);
--> statement-breakpoint
CREATE TABLE erp_loyalty_entry (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  ou_id uuid NOT NULL,
  phone text NOT NULL,
  lot_id uuid NOT NULL,
  bill_id uuid,
  kind text NOT NULL CHECK(kind IN ('earn','refund','redeem','reverse','expire')),
  on_date date NOT NULL,
  points int NOT NULL CHECK(points<>0),
  value bigint NOT NULL CHECK(sign(value)=sign(points)),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,lot_id) REFERENCES erp_loyalty_lot(org_id,id),
  FOREIGN KEY(org_id,bill_id) REFERENCES erp_bill(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_loyalty_entry_phone ON erp_loyalty_entry(org_id,phone,on_date);
--> statement-breakpoint
ALTER TABLE erp_loyalty_rule ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_loyalty_rule FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_loyalty_rule USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
ALTER TABLE erp_loyalty_lot ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_loyalty_lot FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_loyalty_lot USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
ALTER TABLE erp_loyalty_entry ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_loyalty_entry FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_loyalty_entry USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_loyalty_rule, erp_loyalty_lot, erp_loyalty_entry FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_loyalty_rule, erp_loyalty_lot, erp_loyalty_entry TO mba_app;
--> statement-breakpoint
GRANT UPDATE(points_left) ON erp_loyalty_lot TO mba_app;
--> statement-breakpoint
ALTER TABLE erp_bill_tender DROP CONSTRAINT erp_bill_tender_mode_check;
--> statement-breakpoint
ALTER TABLE erp_bill_tender ADD CONSTRAINT erp_bill_tender_mode_check CHECK(mode IN ('cash','card','upi','gift_voucher','wallet','credit','loyalty'));
--> statement-breakpoint
ALTER TABLE erp_journal DROP CONSTRAINT erp_journal_source_type_check;
--> statement-breakpoint
ALTER TABLE erp_journal ADD CONSTRAINT erp_journal_source_type_check CHECK(source_type IN ('grc','transfer_out','transfer_in','purchase_invoice','payment','manual','reversal','pos_bill','petty_cash','day_end','deficit','challan','sales_invoice','sales_return','receipt','job_issue','job_receipt','job_return','job_close','debit_note','bank','year_close','voucher_sale','opening','sis_sale','stock_count','loyalty'));
