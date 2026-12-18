-- ERP E9: gift vouchers sold at the counter and redeemed as a tender (GST is
-- charged on the goods when redeemed, not on the voucher), and store access:
-- a cashier or manager given stores may bill only there.
CREATE TABLE erp_gift_voucher (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  code text NOT NULL CHECK(code ~ '^GV[A-Z0-9]{10}$'),
  site_id uuid NOT NULL,
  day_id uuid,
  sold_on date NOT NULL,
  expires_on date NOT NULL,
  value bigint NOT NULL CHECK(value BETWEEN 100 AND 100000000),
  balance bigint NOT NULL CHECK(balance>=0 AND balance<=value),
  mode text NOT NULL CHECK(mode IN ('cash','card','upi')),
  reference text CHECK(reference IS NULL OR char_length(reference)<=40),
  CHECK(expires_on>sold_on),
  UNIQUE(org_id,code),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,day_id) REFERENCES erp_pos_day(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_voucher_use (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  voucher_id uuid NOT NULL,
  bill_id uuid NOT NULL,
  amount bigint NOT NULL CHECK(amount>0),
  UNIQUE(org_id,voucher_id,bill_id),
  FOREIGN KEY(org_id,voucher_id) REFERENCES erp_gift_voucher(org_id,id),
  FOREIGN KEY(org_id,bill_id) REFERENCES erp_bill(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_site_user (
  org_id uuid NOT NULL REFERENCES organization(id),
  site_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  PRIMARY KEY(org_id,site_id,user_id),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id)
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['erp_gift_voucher','erp_voucher_use','erp_site_user'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
 EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
 EXECUTE format('GRANT SELECT,INSERT ON %I TO mba_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
GRANT UPDATE(balance) ON erp_gift_voucher TO mba_app;
--> statement-breakpoint
GRANT DELETE ON erp_site_user TO mba_app;
--> statement-breakpoint
ALTER TABLE erp_journal DROP CONSTRAINT erp_journal_source_type_check;
--> statement-breakpoint
ALTER TABLE erp_journal ADD CONSTRAINT erp_journal_source_type_check CHECK(source_type IN ('grc','transfer_out','transfer_in','purchase_invoice','payment','manual','reversal','pos_bill','petty_cash','day_end','deficit','challan','sales_invoice','sales_return','receipt','job_issue','job_receipt','job_return','job_close','debit_note','bank','year_close','voucher_sale'));
