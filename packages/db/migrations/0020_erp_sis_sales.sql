-- ERP E14: shop-in-shop (SIS) secondary sales. A counter inside a department
-- store holds the brand's stock; the store reports what it sold and keeps a
-- margin. Terms are insert-only (a change is a new row from a later date).
-- A report moves stock out of the counter at FIFO cost (doc_type 'sale',
-- doc_id = report) and raises one GST invoice to the store.
CREATE TABLE erp_sis_terms (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  site_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  margin_bp int NOT NULL CHECK(margin_bp BETWEEN 0 AND 9999),
  valid_from date NOT NULL,
  UNIQUE(org_id,site_id,valid_from),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,customer_id) REFERENCES erp_customer(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_sis_sale (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  site_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  report_ref text NOT NULL CHECK(char_length(report_ref) BETWEEN 1 AND 40),
  period_from date NOT NULL,
  period_to date NOT NULL,
  margin_bp int NOT NULL CHECK(margin_bp BETWEEN 0 AND 9999),
  qty bigint NOT NULL CHECK(qty>0),
  sale_value bigint NOT NULL CHECK(sale_value>0),
  margin bigint NOT NULL CHECK(margin>=0),
  cost bigint NOT NULL CHECK(cost>=0),
  invoice_id uuid NOT NULL,
  CHECK(period_from<=period_to),
  UNIQUE(org_id,site_id,report_ref),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,customer_id) REFERENCES erp_customer(org_id,id),
  FOREIGN KEY(org_id,invoice_id) REFERENCES erp_sales_invoice(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_sis_sale_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  UNIQUE(org_id,id),
  sale_id uuid NOT NULL,
  line_no int NOT NULL CHECK(line_no>0),
  item_id uuid NOT NULL,
  qty bigint NOT NULL CHECK(qty>0),
  sale_value bigint NOT NULL CHECK(sale_value>0),
  margin bigint NOT NULL CHECK(margin>=0),
  cost bigint NOT NULL CHECK(cost>=0),
  UNIQUE(org_id,sale_id,line_no),
  FOREIGN KEY(org_id,sale_id) REFERENCES erp_sis_sale(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id)
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['erp_sis_terms','erp_sis_sale','erp_sis_sale_line'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
 EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
 EXECUTE format('GRANT SELECT,INSERT ON %I TO mba_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE erp_journal DROP CONSTRAINT erp_journal_source_type_check;
--> statement-breakpoint
ALTER TABLE erp_journal ADD CONSTRAINT erp_journal_source_type_check CHECK(source_type IN ('grc','transfer_out','transfer_in','purchase_invoice','payment','manual','reversal','pos_bill','petty_cash','day_end','deficit','challan','sales_invoice','sales_return','receipt','job_issue','job_receipt','job_return','job_close','debit_note','bank','year_close','voucher_sale','opening','sis_sale'));
--> statement-breakpoint
-- An invoice line for goods came from a challan until now; a shop-in-shop
-- report bills items straight from the counter (erp_sis_sale links the site).
DO $$
DECLARE n text;
BEGIN
 SELECT conname INTO n FROM pg_constraint
 WHERE conrelid='erp_sales_invoice_line'::regclass AND contype='c'
   AND pg_get_constraintdef(oid) LIKE '%(challan_line_id IS NULL) = (item_id IS NULL)%';
 IF n IS NULL THEN RAISE EXCEPTION 'erp_sales_invoice_line challan check not found'; END IF;
 EXECUTE format('ALTER TABLE erp_sales_invoice_line DROP CONSTRAINT %I',n);
END $$;
--> statement-breakpoint
ALTER TABLE erp_sales_invoice_line ADD CONSTRAINT erp_sales_invoice_line_challan_item CHECK(challan_line_id IS NULL OR item_id IS NOT NULL);
