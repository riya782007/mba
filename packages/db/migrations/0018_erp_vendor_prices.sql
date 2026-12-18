-- ERP E11: vendor price lists. A vendor's agreed purchase rate for one SKU or
-- for a whole style, from a date. Insert-only: a new rate from a later date
-- replaces an old one, so every purchase order can be traced to its rate.
CREATE TABLE erp_vendor_price (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  vendor_id uuid NOT NULL,
  style_id uuid,
  item_id uuid,
  rate bigint NOT NULL CHECK(rate>=0),
  valid_from date NOT NULL,
  CHECK((style_id IS NULL)<>(item_id IS NULL)),
  FOREIGN KEY(org_id,vendor_id) REFERENCES erp_vendor(org_id,id),
  FOREIGN KEY(org_id,style_id) REFERENCES erp_style(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX erp_vendor_price_item ON erp_vendor_price(org_id,vendor_id,item_id,valid_from) WHERE item_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX erp_vendor_price_style ON erp_vendor_price(org_id,vendor_id,style_id,valid_from) WHERE style_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE erp_vendor_price ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_vendor_price FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_vendor_price USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_vendor_price FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_vendor_price TO mba_app;
--> statement-breakpoint
-- The vendor's list rate when the order was written (null when none applied),
-- so approvers can see lines ordered above the agreed rate.
ALTER TABLE erp_po_line ADD COLUMN list_rate bigint CHECK(list_rate>=0);
