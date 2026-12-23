-- Warehouse bins: shelf or rack locations inside a store or warehouse. Bins
-- sit on top of the site's stock: the site's ledger stays the record of what
-- is on hand, and bins say where it is. Stock is put away from the site's
-- unbinned quantity into a bin, moved between bins, and picked back out of a
-- bin when it leaves. Every move is kept. Bins are switched off, never
-- deleted. Runs after 0030 (salespeople).
CREATE TABLE erp_bin (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  site_id uuid NOT NULL,
  code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9-]{0,15}$'),
  zone text CHECK(zone IS NULL OR char_length(zone) BETWEEN 1 AND 40),
  active boolean NOT NULL DEFAULT true,
  UNIQUE(org_id,site_id,code),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_bin_stock (
  org_id uuid NOT NULL REFERENCES organization(id),
  bin_id uuid NOT NULL,
  item_id uuid NOT NULL,
  qty bigint NOT NULL CHECK(qty>=0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,bin_id,item_id),
  FOREIGN KEY(org_id,bin_id) REFERENCES erp_bin(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_bin_stock_item ON erp_bin_stock(org_id,item_id) WHERE qty>0;
--> statement-breakpoint
CREATE TABLE erp_bin_move (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  site_id uuid NOT NULL,
  item_id uuid NOT NULL,
  from_bin uuid,
  to_bin uuid,
  qty bigint NOT NULL CHECK(qty>0),
  note text CHECK(note IS NULL OR char_length(note)<=200),
  CHECK(from_bin IS NOT NULL OR to_bin IS NOT NULL),
  CHECK(from_bin IS DISTINCT FROM to_bin),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id),
  FOREIGN KEY(org_id,from_bin) REFERENCES erp_bin(org_id,id),
  FOREIGN KEY(org_id,to_bin) REFERENCES erp_bin(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_bin_move_site ON erp_bin_move(org_id,site_id,created_at);
--> statement-breakpoint
ALTER TABLE erp_bin ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_bin FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_bin USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
ALTER TABLE erp_bin_stock ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_bin_stock FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_bin_stock USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
ALTER TABLE erp_bin_move ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_bin_move FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_bin_move USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_bin FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_bin TO mba_app;
--> statement-breakpoint
GRANT UPDATE(zone,active) ON erp_bin TO mba_app;
--> statement-breakpoint
REVOKE ALL ON erp_bin_stock FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_bin_stock TO mba_app;
--> statement-breakpoint
GRANT UPDATE(qty,updated_at) ON erp_bin_stock TO mba_app;
--> statement-breakpoint
REVOKE ALL ON erp_bin_move FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_bin_move TO mba_app;
