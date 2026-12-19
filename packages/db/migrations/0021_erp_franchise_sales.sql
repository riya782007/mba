-- ERP E15: franchise (unmanaged) store sales reports. The franchisee's stock
-- is not in the brand's books, so a report moves no stock and posts nothing;
-- it is kept for sell-through reporting. One report number once per store,
-- and two reports of one store cannot cover the same dates.
CREATE TABLE erp_franchise_sale (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  site_id uuid NOT NULL,
  report_ref text NOT NULL CHECK(char_length(report_ref) BETWEEN 1 AND 40),
  period_from date NOT NULL,
  period_to date NOT NULL,
  qty bigint NOT NULL CHECK(qty>0),
  sale_value bigint NOT NULL CHECK(sale_value>0),
  CHECK(period_from<=period_to),
  UNIQUE(org_id,site_id,report_ref),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_franchise_sale_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  UNIQUE(org_id,id),
  sale_id uuid NOT NULL,
  line_no int NOT NULL CHECK(line_no>0),
  item_id uuid NOT NULL,
  qty bigint NOT NULL CHECK(qty>0),
  sale_value bigint NOT NULL CHECK(sale_value>0),
  UNIQUE(org_id,sale_id,line_no),
  FOREIGN KEY(org_id,sale_id) REFERENCES erp_franchise_sale(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id)
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['erp_franchise_sale','erp_franchise_sale_line'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
 EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
 EXECUTE format('GRANT SELECT,INSERT ON %I TO mba_app',t);
 END LOOP;
END $$;
