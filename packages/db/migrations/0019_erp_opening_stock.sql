-- ERP E13: opening stock. One document per import at one store or warehouse;
-- its lines are the FIFO layers (source_type 'opening', source_id = document)
-- and stock movements (doc_type 'opening'). Finance posts Dr Inventory,
-- Cr Opening balance, to be moved into capital by the accountant.
CREATE TABLE erp_opening_stock (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  site_id uuid NOT NULL,
  on_date date NOT NULL,
  lines int NOT NULL CHECK(lines>0),
  qty bigint NOT NULL CHECK(qty>0),
  value bigint NOT NULL CHECK(value>=0),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id)
);
--> statement-breakpoint
ALTER TABLE erp_opening_stock ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_opening_stock FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_opening_stock USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_opening_stock FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_opening_stock TO mba_app;
--> statement-breakpoint
ALTER TABLE erp_journal DROP CONSTRAINT erp_journal_source_type_check;
--> statement-breakpoint
ALTER TABLE erp_journal ADD CONSTRAINT erp_journal_source_type_check CHECK(source_type IN ('grc','transfer_out','transfer_in','purchase_invoice','payment','manual','reversal','pos_bill','petty_cash','day_end','deficit','challan','sales_invoice','sales_return','receipt','job_issue','job_receipt','job_return','job_close','debit_note','bank','year_close','voucher_sale','opening'));
