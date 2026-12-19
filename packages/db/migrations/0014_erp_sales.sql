-- ERP E4 sales and distribution: customers with credit limits, B2B price lists,
-- sales orders (credit hold and release), delivery challans that move stock,
-- GST sales invoices against challans, service invoices, customer receipts and
-- sales returns (credit notes). Documents are insert-only except the status and
-- progress columns granted below.
CREATE TABLE erp_price_list (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9-]{0,11}$'),
  name text NOT NULL CHECK(char_length(name) BETWEEN 2 AND 80),
  rules jsonb NOT NULL CHECK(jsonb_typeof(rules)='array' AND jsonb_array_length(rules)<=500),
  UNIQUE(org_id,code)
);
--> statement-breakpoint
CREATE TABLE erp_customer (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9-]{0,11}$'),
  name text NOT NULL CHECK(char_length(name) BETWEEN 2 AND 100),
  gstin text CHECK(gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  state_code text NOT NULL CHECK(state_code ~ '^(0[1-9]|[12][0-9]|3[0-8]|97|99)$'),
  credit_limit bigint CHECK(credit_limit IS NULL OR credit_limit>=0),
  credit_days int NOT NULL DEFAULT 30 CHECK(credit_days BETWEEN 0 AND 365),
  price_list_id uuid,
  phone text CHECK(phone IS NULL OR phone ~ '^[6-9][0-9]{9}$'),
  active boolean NOT NULL DEFAULT true,
  CHECK(gstin IS NULL OR substr(gstin,1,2)=state_code),
  UNIQUE(org_id,code),
  FOREIGN KEY(org_id,price_list_id) REFERENCES erp_price_list(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_so (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  site_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  doc_no text NOT NULL CHECK(char_length(doc_no) BETWEEN 1 AND 16),
  doc_date date NOT NULL,
  status text NOT NULL CHECK(status IN ('open','held','closed','cancelled')),
  value bigint NOT NULL CHECK(value>=0),
  released_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,ou_id,doc_no),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,customer_id) REFERENCES erp_customer(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_so_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  UNIQUE(org_id,id),
  so_id uuid NOT NULL,
  line_no int NOT NULL CHECK(line_no>0),
  item_id uuid NOT NULL,
  qty bigint NOT NULL CHECK(qty>0),
  rate bigint NOT NULL CHECK(rate>=0),
  discount_bp int NOT NULL DEFAULT 0 CHECK(discount_bp BETWEEN 0 AND 10000),
  rule text,
  qty_dispatched bigint NOT NULL DEFAULT 0 CHECK(qty_dispatched>=0 AND qty_dispatched<=qty),
  UNIQUE(org_id,so_id,line_no),
  FOREIGN KEY(org_id,so_id) REFERENCES erp_so(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_sales_invoice (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('goods','service')),
  doc_no text NOT NULL CHECK(char_length(doc_no) BETWEEN 1 AND 16),
  doc_date date NOT NULL,
  due_date date NOT NULL,
  place_of_supply text NOT NULL CHECK(place_of_supply ~ '^(0[1-9]|[12][0-9]|3[0-8]|97|99)$'),
  taxable bigint NOT NULL CHECK(taxable>=0),
  cgst bigint NOT NULL CHECK(cgst>=0),
  sgst bigint NOT NULL CHECK(sgst>=0),
  igst bigint NOT NULL CHECK(igst>=0),
  round_off bigint NOT NULL CHECK(abs(round_off)<=50),
  total bigint NOT NULL,
  ewb_required boolean NOT NULL DEFAULT false,
  CHECK(total=taxable+cgst+sgst+igst+round_off),
  CHECK(igst=0 OR cgst+sgst=0),
  CHECK(due_date>=doc_date),
  UNIQUE(org_id,ou_id,doc_no),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,customer_id) REFERENCES erp_customer(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_challan (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  site_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  so_id uuid NOT NULL,
  doc_no text NOT NULL CHECK(char_length(doc_no) BETWEEN 1 AND 16),
  doc_date date NOT NULL,
  cost bigint NOT NULL CHECK(cost>=0),
  invoice_id uuid,
  UNIQUE(org_id,ou_id,doc_no),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,customer_id) REFERENCES erp_customer(org_id,id),
  FOREIGN KEY(org_id,so_id) REFERENCES erp_so(org_id,id),
  FOREIGN KEY(org_id,invoice_id) REFERENCES erp_sales_invoice(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_challan_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  UNIQUE(org_id,id),
  challan_id uuid NOT NULL,
  line_no int NOT NULL CHECK(line_no>0),
  so_line_id uuid NOT NULL,
  item_id uuid NOT NULL,
  qty bigint NOT NULL CHECK(qty>0),
  cost bigint NOT NULL CHECK(cost>=0),
  UNIQUE(org_id,challan_id,line_no),
  FOREIGN KEY(org_id,challan_id) REFERENCES erp_challan(org_id,id),
  FOREIGN KEY(org_id,so_line_id) REFERENCES erp_so_line(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_sales_invoice_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  UNIQUE(org_id,id),
  invoice_id uuid NOT NULL,
  line_no int NOT NULL CHECK(line_no>0),
  challan_line_id uuid,
  item_id uuid,
  description text CHECK(description IS NULL OR char_length(description) BETWEEN 2 AND 120),
  hsn text NOT NULL CHECK(hsn ~ '^[0-9]{4}([0-9]{2}){0,2}$'),
  qty bigint NOT NULL CHECK(qty>0),
  rate bigint NOT NULL CHECK(rate>=0),
  discount_bp int NOT NULL DEFAULT 0 CHECK(discount_bp BETWEEN 0 AND 10000),
  taxable bigint NOT NULL CHECK(taxable>=0),
  tax_bp int NOT NULL CHECK(tax_bp BETWEEN 0 AND 4000),
  cgst bigint NOT NULL CHECK(cgst>=0),
  sgst bigint NOT NULL CHECK(sgst>=0),
  igst bigint NOT NULL CHECK(igst>=0),
  cost bigint NOT NULL DEFAULT 0 CHECK(cost>=0),
  CHECK((challan_line_id IS NULL)=(item_id IS NULL)),
  CHECK(item_id IS NOT NULL OR description IS NOT NULL),
  UNIQUE(org_id,challan_line_id),
  UNIQUE(org_id,invoice_id,line_no),
  FOREIGN KEY(org_id,invoice_id) REFERENCES erp_sales_invoice(org_id,id),
  FOREIGN KEY(org_id,challan_line_id) REFERENCES erp_challan_line(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_sales_return (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  site_id uuid,
  doc_no text NOT NULL CHECK(char_length(doc_no) BETWEEN 1 AND 16),
  doc_date date NOT NULL,
  reason text NOT NULL CHECK(char_length(reason) BETWEEN 2 AND 120),
  taxable bigint NOT NULL CHECK(taxable>=0),
  cgst bigint NOT NULL CHECK(cgst>=0),
  sgst bigint NOT NULL CHECK(sgst>=0),
  igst bigint NOT NULL CHECK(igst>=0),
  total bigint NOT NULL CHECK(total=taxable+cgst+sgst+igst),
  cost bigint NOT NULL CHECK(cost>=0),
  UNIQUE(org_id,ou_id,doc_no),
  FOREIGN KEY(org_id,invoice_id) REFERENCES erp_sales_invoice(org_id,id),
  FOREIGN KEY(org_id,customer_id) REFERENCES erp_customer(org_id,id),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_sales_return_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  return_id uuid NOT NULL,
  invoice_line_id uuid NOT NULL,
  qty bigint NOT NULL CHECK(qty>0),
  taxable bigint NOT NULL CHECK(taxable>=0),
  cgst bigint NOT NULL CHECK(cgst>=0),
  sgst bigint NOT NULL CHECK(sgst>=0),
  igst bigint NOT NULL CHECK(igst>=0),
  cost bigint NOT NULL CHECK(cost>=0),
  FOREIGN KEY(org_id,return_id) REFERENCES erp_sales_return(org_id,id),
  FOREIGN KEY(org_id,invoice_line_id) REFERENCES erp_sales_invoice_line(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_receipt (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  ou_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  account_id uuid NOT NULL,
  doc_no text NOT NULL CHECK(char_length(doc_no) BETWEEN 1 AND 16),
  doc_date date NOT NULL,
  amount bigint NOT NULL CHECK(amount>0),
  mode text NOT NULL CHECK(mode IN ('neft','rtgs','imps','upi','cheque','cash')),
  reference text CHECK(reference IS NULL OR char_length(reference)<=40),
  UNIQUE(org_id,ou_id,doc_no),
  FOREIGN KEY(org_id,customer_id) REFERENCES erp_customer(org_id,id),
  FOREIGN KEY(org_id,account_id) REFERENCES erp_account(org_id,id)
);
--> statement-breakpoint
ALTER TABLE erp_journal_line ADD COLUMN customer_id uuid;
--> statement-breakpoint
ALTER TABLE erp_journal_line ADD CONSTRAINT erp_journal_line_customer FOREIGN KEY(org_id,customer_id) REFERENCES erp_customer(org_id,id);
--> statement-breakpoint
CREATE INDEX erp_journal_line_customer_idx ON erp_journal_line(org_id,customer_id) WHERE customer_id IS NOT NULL;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['erp_price_list','erp_customer','erp_so','erp_so_line','erp_sales_invoice','erp_challan','erp_challan_line','erp_sales_invoice_line','erp_sales_return','erp_sales_return_line','erp_receipt'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
 EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
 EXECUTE format('GRANT SELECT,INSERT ON %I TO mba_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
GRANT UPDATE(name,rules,version,updated_at,updated_by) ON erp_price_list TO mba_app;
--> statement-breakpoint
GRANT UPDATE(name,gstin,state_code,credit_limit,credit_days,price_list_id,phone,active,version,updated_at,updated_by) ON erp_customer TO mba_app;
--> statement-breakpoint
GRANT UPDATE(status,released_by,version,updated_at,updated_by) ON erp_so TO mba_app;
--> statement-breakpoint
GRANT UPDATE(qty_dispatched) ON erp_so_line TO mba_app;
--> statement-breakpoint
GRANT UPDATE(invoice_id) ON erp_challan TO mba_app;
--> statement-breakpoint
ALTER TABLE erp_journal DROP CONSTRAINT erp_journal_source_type_check;
--> statement-breakpoint
ALTER TABLE erp_journal ADD CONSTRAINT erp_journal_source_type_check CHECK(source_type IN ('grc','transfer_out','transfer_in','purchase_invoice','payment','manual','reversal','pos_bill','petty_cash','day_end','deficit','challan','sales_invoice','sales_return','receipt'));
--> statement-breakpoint
ALTER TABLE erp_number_series DROP CONSTRAINT erp_number_series_doc_type_check;
--> statement-breakpoint
ALTER TABLE erp_number_series ADD CONSTRAINT erp_number_series_doc_type_check CHECK(doc_type IN ('po','grc','purchase_invoice','purchase_return','debit_note','credit_note','transfer_out','transfer_in','sales_order','delivery_challan','sales_invoice','sales_return','service_invoice','pos_bill','journal','job_order','payment','receipt'));
