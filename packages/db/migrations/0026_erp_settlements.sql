-- Card and UPI settlements. The payment provider pays a store's card and UPI
-- takings into the bank a day or two later, less its charge (MDR) and GST on
-- that charge. A settlement records one payout: which bank account it reached,
-- the provider's reference (UTR) and, per business day and payment mode, what
-- it settled and charged. Posting clears "Card and UPI settlements due" for
-- the gross, debits the bank for the net and books the charge and its input
-- GST, so the bank line matches the journal and the clearing account shows
-- only takings not yet paid. A wrong entry is cancelled by a reversing journal.
-- Runs after 0025 (offline counters).
CREATE TABLE erp_settlement (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  site_id uuid NOT NULL,
  account_id uuid NOT NULL,
  provider text NOT NULL CHECK(char_length(provider) BETWEEN 2 AND 40),
  reference text NOT NULL CHECK(char_length(reference) BETWEEN 1 AND 40),
  settled_on date NOT NULL,
  gross bigint NOT NULL,
  fee bigint NOT NULL CHECK(fee>=0),
  fee_gst bigint NOT NULL CHECK(fee_gst>=0),
  net bigint NOT NULL CHECK(net>0),
  fee_tax text NOT NULL CHECK(fee_tax IN ('igst','cgst_sgst')),
  note text CHECK(note IS NULL OR char_length(note)<=200),
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES app_user(id),
  CHECK(net=gross-fee-fee_gst),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,account_id) REFERENCES erp_account(org_id,id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX erp_settlement_ref ON erp_settlement(org_id,lower(provider),reference) WHERE cancelled_at IS NULL;
--> statement-breakpoint
CREATE INDEX erp_settlement_site ON erp_settlement(org_id,site_id,settled_on);
--> statement-breakpoint
CREATE TABLE erp_settlement_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  settlement_id uuid NOT NULL,
  business_date date NOT NULL,
  mode text NOT NULL CHECK(mode IN ('card','upi','wallet')),
  gross bigint NOT NULL,
  fee bigint NOT NULL CHECK(fee>=0),
  fee_gst bigint NOT NULL CHECK(fee_gst>=0),
  FOREIGN KEY(org_id,settlement_id) REFERENCES erp_settlement(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_settlement_line_doc ON erp_settlement_line(settlement_id);
--> statement-breakpoint
ALTER TABLE erp_settlement ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_settlement FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_settlement USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
ALTER TABLE erp_settlement_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_settlement_line FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_settlement_line USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_settlement FROM mba_app;
--> statement-breakpoint
REVOKE ALL ON erp_settlement_line FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_settlement TO mba_app;
--> statement-breakpoint
GRANT UPDATE(cancelled_at,cancelled_by) ON erp_settlement TO mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_settlement_line TO mba_app;
--> statement-breakpoint
ALTER TABLE erp_journal DROP CONSTRAINT erp_journal_source_type_check;
--> statement-breakpoint
ALTER TABLE erp_journal ADD CONSTRAINT erp_journal_source_type_check CHECK(source_type IN ('grc','transfer_out','transfer_in','purchase_invoice','payment','manual','reversal','pos_bill','petty_cash','day_end','deficit','challan','sales_invoice','sales_return','receipt','job_issue','job_receipt','job_return','job_close','debit_note','bank','year_close','voucher_sale','opening','sis_sale','stock_count','loyalty','settlement'));
