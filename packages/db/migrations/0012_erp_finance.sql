-- ERP E2 finance: chart of accounts, immutable balanced journals, purchase
-- invoices (GRNI clearing, input tax credit, TDS, price variance) and vendor
-- payments. Journals are insert-only: corrections are reversing entries.
CREATE TABLE erp_account (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  code text NOT NULL CHECK(code ~ '^[0-9]{3,6}$'),
  name text NOT NULL CHECK(char_length(name) BETWEEN 2 AND 80),
  kind text NOT NULL CHECK(kind IN ('asset','liability','equity','income','expense')),
  -- Accounts the posting rules need (INVENTORY, GRNI, ACCOUNTS_PAYABLE, ...).
  system_key text CHECK(system_key IS NULL OR system_key ~ '^[A-Z_]{3,40}$'),
  -- Cash and bank accounts can be chosen as a payment source.
  is_cash boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  UNIQUE(org_id,code)
);
--> statement-breakpoint
CREATE UNIQUE INDEX erp_account_system ON erp_account(org_id,system_key) WHERE system_key IS NOT NULL;
--> statement-breakpoint
CREATE TABLE erp_journal (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  on_date date NOT NULL,
  fiscal_year text GENERATED ALWAYS AS (erp_fiscal_year(on_date)) STORED,
  source_type text NOT NULL CHECK(source_type IN ('grc','transfer_out','transfer_in','purchase_invoice','payment','manual','reversal')),
  source_id uuid,
  reference text NOT NULL CHECK(char_length(reference) BETWEEN 1 AND 40),
  narration text CHECK(narration IS NULL OR char_length(narration)<=200),
  reverses uuid,
  CHECK((source_type='manual')=(source_id IS NULL)),
  CHECK((source_type='reversal')=(reverses IS NOT NULL)),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,reverses) REFERENCES erp_journal(org_id,id)
);
--> statement-breakpoint
-- Exactly one automatic journal per source document: retries and backfills are no-ops.
CREATE UNIQUE INDEX erp_journal_source ON erp_journal(org_id,source_type,source_id) WHERE source_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX erp_journal_reversed_once ON erp_journal(org_id,reverses) WHERE reverses IS NOT NULL;
--> statement-breakpoint
CREATE TABLE erp_journal_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  UNIQUE(org_id,id),
  journal_id uuid NOT NULL,
  line_no int NOT NULL CHECK(line_no>0),
  account_id uuid NOT NULL,
  debit bigint NOT NULL DEFAULT 0 CHECK(debit>=0),
  credit bigint NOT NULL DEFAULT 0 CHECK(credit>=0),
  vendor_id uuid,
  site_id uuid,
  CHECK((debit>0)<>(credit>0)),
  UNIQUE(journal_id,line_no),
  FOREIGN KEY(org_id,journal_id) REFERENCES erp_journal(org_id,id),
  FOREIGN KEY(org_id,account_id) REFERENCES erp_account(org_id,id),
  FOREIGN KEY(org_id,vendor_id) REFERENCES erp_vendor(org_id,id),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_journal_line_account ON erp_journal_line(org_id,account_id);
--> statement-breakpoint
CREATE INDEX erp_journal_line_vendor ON erp_journal_line(org_id,vendor_id) WHERE vendor_id IS NOT NULL;
--> statement-breakpoint
-- Checked at commit: every journal has at least two lines and balances.
CREATE FUNCTION erp_assert_journal_balanced(j uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE n int; dr bigint; cr bigint;
BEGIN
 SELECT count(*),coalesce(sum(debit),0),coalesce(sum(credit),0) INTO n,dr,cr FROM erp_journal_line WHERE journal_id=j;
 IF n<2 OR dr<>cr THEN
  RAISE EXCEPTION 'JOURNAL_NOT_BALANCED' USING ERRCODE='23514', DETAIL=format('journal %s: %s lines, debit %s, credit %s',j,n,dr,cr);
 END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION erp_journal_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN PERFORM erp_assert_journal_balanced(NEW.id); RETURN NULL; END $$;
--> statement-breakpoint
CREATE FUNCTION erp_journal_line_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN PERFORM erp_assert_journal_balanced(NEW.journal_id); RETURN NULL; END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER erp_journal_balanced AFTER INSERT ON erp_journal
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION erp_journal_balanced();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER erp_journal_line_balanced AFTER INSERT ON erp_journal_line
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION erp_journal_line_balanced();
--> statement-breakpoint
ALTER TABLE erp_grc ADD COLUMN invoice_id uuid;
--> statement-breakpoint
CREATE TABLE erp_purchase_invoice (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  vendor_id uuid NOT NULL,
  doc_no text NOT NULL,
  doc_date date NOT NULL,
  fiscal_year text GENERATED ALWAYS AS (erp_fiscal_year(doc_date)) STORED,
  vendor_invoice_no text NOT NULL CHECK(char_length(vendor_invoice_no) BETWEEN 1 AND 16),
  vendor_invoice_key text NOT NULL,
  vendor_invoice_date date NOT NULL,
  vendor_fiscal_year text GENERATED ALWAYS AS (erp_fiscal_year(vendor_invoice_date)) STORED,
  grni bigint NOT NULL CHECK(grni>=0),
  taxable bigint NOT NULL CHECK(taxable>=0),
  cgst bigint NOT NULL CHECK(cgst>=0),
  sgst bigint NOT NULL CHECK(sgst>=0),
  igst bigint NOT NULL CHECK(igst>=0),
  tds bigint NOT NULL DEFAULT 0 CHECK(tds>=0),
  tds_section text CHECK(tds_section IS NULL OR tds_section ~ '^[0-9]{3}[A-Z]{0,2}$'),
  payable bigint NOT NULL CHECK(payable>=0),
  due_date date NOT NULL,
  CHECK(cgst=sgst),
  CHECK(igst=0 OR cgst=0),
  CHECK(payable=taxable+cgst+sgst+igst-tds),
  CHECK(vendor_invoice_date<=doc_date),
  UNIQUE(org_id,ou_id,fiscal_year,doc_no),
  -- The same vendor bill can never be booked twice in its financial year.
  UNIQUE(org_id,vendor_id,vendor_fiscal_year,vendor_invoice_key),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,vendor_id) REFERENCES erp_vendor(org_id,id)
);
--> statement-breakpoint
ALTER TABLE erp_grc ADD CONSTRAINT erp_grc_invoice FOREIGN KEY(org_id,invoice_id) REFERENCES erp_purchase_invoice(org_id,id);
--> statement-breakpoint
CREATE TABLE erp_payment (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  vendor_id uuid NOT NULL,
  account_id uuid NOT NULL,
  doc_no text NOT NULL,
  doc_date date NOT NULL,
  fiscal_year text GENERATED ALWAYS AS (erp_fiscal_year(doc_date)) STORED,
  amount bigint NOT NULL CHECK(amount>0),
  mode text NOT NULL CHECK(mode IN ('neft','rtgs','imps','upi','cheque','cash')),
  reference text CHECK(reference IS NULL OR char_length(reference)<=40),
  UNIQUE(org_id,ou_id,fiscal_year,doc_no),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,vendor_id) REFERENCES erp_vendor(org_id,id),
  FOREIGN KEY(org_id,account_id) REFERENCES erp_account(org_id,id)
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['erp_account','erp_journal','erp_journal_line','erp_purchase_invoice','erp_payment'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
 EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
 EXECUTE format('GRANT SELECT,INSERT ON %I TO mba_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
GRANT UPDATE(name,active,is_cash,version,updated_at,updated_by) ON erp_account TO mba_app;
--> statement-breakpoint
GRANT UPDATE(invoice_id) ON erp_grc TO mba_app;
--> statement-breakpoint
GRANT UPDATE(processed_at) ON erp_outbox TO mba_app;
--> statement-breakpoint
-- Inventory account balance per entity minus the stock book at FIFO cost.
-- Must be zero for every entity once finance is switched on.
CREATE FUNCTION erp_inventory_gap()
RETURNS TABLE(ou_id uuid, ledger bigint, stock bigint)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 WITH g AS (
  SELECT j.ou_id, sum(l.debit-l.credit)::bigint v FROM erp_journal_line l
  JOIN erp_journal j ON j.id=l.journal_id JOIN erp_account a ON a.id=l.account_id
  WHERE a.system_key='INVENTORY' GROUP BY 1),
 s AS (
  SELECT st.ou_id, sum(y.value_left)::bigint v FROM erp_stock_layer y JOIN erp_site st ON st.id=y.site_id GROUP BY 1)
 SELECT coalesce(g.ou_id,s.ou_id), coalesce(g.v,0), coalesce(s.v,0)
 FROM g FULL JOIN s ON g.ou_id=s.ou_id WHERE coalesce(g.v,0)<>coalesce(s.v,0)
$$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION erp_inventory_gap() TO mba_app;
--> statement-breakpoint
ALTER TABLE erp_number_series DROP CONSTRAINT erp_number_series_doc_type_check;
--> statement-breakpoint
ALTER TABLE erp_number_series ADD CONSTRAINT erp_number_series_doc_type_check CHECK(doc_type IN ('po','grc','purchase_invoice','purchase_return','debit_note','credit_note','transfer_out','transfer_in','sales_order','delivery_challan','sales_invoice','sales_return','service_invoice','pos_bill','journal','job_order','payment'));
