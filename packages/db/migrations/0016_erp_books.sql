-- ERP E8 books: vendor bill lines (so goods can go back), debit notes for
-- purchase returns, bank statements with reconciliation, and year-end closing.
CREATE TABLE erp_purchase_invoice_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  UNIQUE(org_id,id),
  invoice_id uuid NOT NULL,
  grc_line_id uuid NOT NULL,
  qty bigint NOT NULL CHECK(qty>0),
  rate bigint NOT NULL CHECK(rate>=0),
  taxable bigint NOT NULL CHECK(taxable>=0),
  tax_bp int NOT NULL CHECK(tax_bp BETWEEN 0 AND 4000),
  cgst bigint NOT NULL CHECK(cgst>=0),
  sgst bigint NOT NULL CHECK(sgst>=0),
  igst bigint NOT NULL CHECK(igst>=0),
  UNIQUE(org_id,grc_line_id),
  FOREIGN KEY(org_id,invoice_id) REFERENCES erp_purchase_invoice(org_id,id),
  FOREIGN KEY(org_id,grc_line_id) REFERENCES erp_grc_line(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_debit_note (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  vendor_id uuid NOT NULL,
  site_id uuid NOT NULL,
  doc_no text NOT NULL CHECK(char_length(doc_no) BETWEEN 1 AND 16),
  doc_date date NOT NULL,
  reason text NOT NULL CHECK(char_length(reason) BETWEEN 2 AND 120),
  taxable bigint NOT NULL CHECK(taxable>=0),
  cgst bigint NOT NULL CHECK(cgst>=0),
  sgst bigint NOT NULL CHECK(sgst>=0),
  igst bigint NOT NULL CHECK(igst>=0),
  tds bigint NOT NULL CHECK(tds>=0),
  total bigint NOT NULL CHECK(total=taxable+cgst+sgst+igst),
  cost bigint NOT NULL CHECK(cost>=0),
  UNIQUE(org_id,ou_id,doc_no),
  FOREIGN KEY(org_id,invoice_id) REFERENCES erp_purchase_invoice(org_id,id),
  FOREIGN KEY(org_id,vendor_id) REFERENCES erp_vendor(org_id,id),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_debit_note_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  note_id uuid NOT NULL,
  invoice_line_id uuid NOT NULL,
  qty bigint NOT NULL CHECK(qty>0),
  taxable bigint NOT NULL CHECK(taxable>=0),
  cgst bigint NOT NULL CHECK(cgst>=0),
  sgst bigint NOT NULL CHECK(sgst>=0),
  igst bigint NOT NULL CHECK(igst>=0),
  cost bigint NOT NULL CHECK(cost>=0),
  FOREIGN KEY(org_id,note_id) REFERENCES erp_debit_note(org_id,id),
  FOREIGN KEY(org_id,invoice_line_id) REFERENCES erp_purchase_invoice_line(org_id,id)
);
--> statement-breakpoint
-- Bank statement lines: + money in, − money out. Imported once (import_key).
CREATE TABLE erp_bank_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  account_id uuid NOT NULL,
  value_date date NOT NULL,
  description text NOT NULL CHECK(char_length(description) BETWEEN 1 AND 200),
  reference text CHECK(reference IS NULL OR char_length(reference)<=60),
  amount bigint NOT NULL CHECK(amount<>0),
  import_key text NOT NULL CHECK(char_length(import_key) BETWEEN 8 AND 300),
  UNIQUE(org_id,account_id,import_key),
  FOREIGN KEY(org_id,account_id) REFERENCES erp_account(org_id,id)
);
--> statement-breakpoint
-- One statement line clears exactly one ledger line on that bank account.
CREATE TABLE erp_bank_match (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  bank_line_id uuid NOT NULL,
  journal_line_id uuid NOT NULL,
  how text NOT NULL CHECK(how IN ('auto','manual','booked')),
  UNIQUE(org_id,bank_line_id),
  UNIQUE(org_id,journal_line_id),
  FOREIGN KEY(org_id,bank_line_id) REFERENCES erp_bank_line(org_id,id)
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['erp_purchase_invoice_line','erp_debit_note','erp_debit_note_line','erp_bank_line','erp_bank_match'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
 EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
 EXECUTE format('GRANT SELECT,INSERT ON %I TO mba_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
-- A wrong match can be undone; nothing else in the books is ever deleted.
GRANT DELETE ON erp_bank_match TO mba_app;
--> statement-breakpoint
ALTER TABLE erp_journal DROP CONSTRAINT erp_journal_source_type_check;
--> statement-breakpoint
ALTER TABLE erp_journal ADD CONSTRAINT erp_journal_source_type_check CHECK(source_type IN ('grc','transfer_out','transfer_in','purchase_invoice','payment','manual','reversal','pos_bill','petty_cash','day_end','deficit','challan','sales_invoice','sales_return','receipt','job_issue','job_receipt','job_return','job_close','debit_note','bank','year_close'));
