-- ERP E6 production: bills of materials (versioned), job orders to job workers,
-- material issue and return, finished-goods receipt at landed cost (material
-- consumed + job charges), cancellation and closure (left-over work in progress
-- written off as wastage). Material at a job worker is valued in its own
-- account (work in progress) until it comes back as finished goods.
CREATE TABLE erp_bom (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  item_id uuid NOT NULL,
  version int NOT NULL CHECK(version>0),
  lines jsonb NOT NULL CHECK(jsonb_typeof(lines)='array' AND jsonb_array_length(lines) BETWEEN 1 AND 100),
  charge_per_piece bigint NOT NULL DEFAULT 0 CHECK(charge_per_piece>=0),
  UNIQUE(org_id,item_id,version),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_job_order (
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
  jobber_id uuid NOT NULL,
  item_id uuid NOT NULL,
  bom_id uuid NOT NULL,
  doc_no text NOT NULL CHECK(char_length(doc_no) BETWEEN 1 AND 16),
  doc_date date NOT NULL,
  qty bigint NOT NULL CHECK(qty>0 AND qty%1000=0),
  rate bigint NOT NULL CHECK(rate>=0),
  qty_received bigint NOT NULL DEFAULT 0 CHECK(qty_received>=0),
  qty_cancelled bigint NOT NULL DEFAULT 0 CHECK(qty_cancelled>=0),
  status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
  CHECK(qty_received+qty_cancelled<=qty),
  UNIQUE(org_id,ou_id,doc_no),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,jobber_id) REFERENCES erp_vendor(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id),
  FOREIGN KEY(org_id,bom_id) REFERENCES erp_bom(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_job_material (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  UNIQUE(org_id,id),
  job_id uuid NOT NULL,
  item_id uuid NOT NULL,
  required bigint NOT NULL CHECK(required>=0),
  issued bigint NOT NULL DEFAULT 0 CHECK(issued>=0),
  issued_value bigint NOT NULL DEFAULT 0 CHECK(issued_value>=0),
  returned bigint NOT NULL DEFAULT 0 CHECK(returned>=0 AND returned<=issued),
  returned_value bigint NOT NULL DEFAULT 0 CHECK(returned_value>=0 AND returned_value<=issued_value),
  UNIQUE(org_id,job_id,item_id),
  FOREIGN KEY(org_id,job_id) REFERENCES erp_job_order(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id)
);
--> statement-breakpoint
-- Every movement against a job order, insert-only.
CREATE TABLE erp_job_doc (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  job_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('issue','receipt','return','cancel','close')),
  doc_no text CHECK(doc_no IS NULL OR char_length(doc_no) BETWEEN 1 AND 16),
  doc_date date NOT NULL,
  qty bigint NOT NULL DEFAULT 0 CHECK(qty>=0),
  material_value bigint NOT NULL DEFAULT 0 CHECK(material_value>=0),
  charges bigint NOT NULL DEFAULT 0 CHECK(charges>=0),
  lines jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(lines)='array'),
  FOREIGN KEY(org_id,job_id) REFERENCES erp_job_order(org_id,id)
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['erp_bom','erp_job_order','erp_job_material','erp_job_doc'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
 EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
 EXECUTE format('GRANT SELECT,INSERT ON %I TO mba_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
GRANT UPDATE(qty_received,qty_cancelled,status,version,updated_at,updated_by) ON erp_job_order TO mba_app;
--> statement-breakpoint
GRANT UPDATE(required,issued,issued_value,returned,returned_value) ON erp_job_material TO mba_app;
--> statement-breakpoint
ALTER TABLE erp_journal DROP CONSTRAINT erp_journal_source_type_check;
--> statement-breakpoint
ALTER TABLE erp_journal ADD CONSTRAINT erp_journal_source_type_check CHECK(source_type IN ('grc','transfer_out','transfer_in','purchase_invoice','payment','manual','reversal','pos_bill','petty_cash','day_end','deficit','challan','sales_invoice','sales_return','receipt','job_issue','job_receipt','job_return','job_close'));
--> statement-breakpoint
ALTER TABLE erp_number_series DROP CONSTRAINT erp_number_series_doc_type_check;
--> statement-breakpoint
ALTER TABLE erp_number_series ADD CONSTRAINT erp_number_series_doc_type_check CHECK(doc_type IN ('po','grc','purchase_invoice','purchase_return','debit_note','credit_note','transfer_out','transfer_in','sales_order','delivery_challan','sales_invoice','sales_return','service_invoice','pos_bill','journal','job_order','payment','receipt','job_receipt'));
