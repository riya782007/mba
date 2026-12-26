-- Channel sales: a website order the shop accepts also becomes an ERP sale
-- at the store the shop picks, so stock, GST, the books and the dashboards
-- show website and counter sales together. One row per order records
-- whether it posted, and why not when it didn't, so it can be tried again.
CREATE TABLE erp_channel (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  channel text NOT NULL CHECK(channel IN ('website')),
  site_id uuid NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  UNIQUE(org_id,channel),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_channel_sale (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  channel text NOT NULL CHECK(channel IN ('website')),
  source_id uuid NOT NULL,
  reference text CHECK(reference IS NULL OR char_length(reference) BETWEEN 1 AND 40),
  status text NOT NULL CHECK(status IN ('posted','failed')),
  bill_id uuid,
  problem text CHECK(problem IS NULL OR problem ~ '^[A-Z][A-Z_]{1,39}$'),
  attempts int NOT NULL DEFAULT 1 CHECK(attempts>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  UNIQUE(org_id,channel,source_id),
  FOREIGN KEY(org_id,bill_id) REFERENCES erp_bill(org_id,id),
  CHECK((status='posted')=(bill_id IS NOT NULL)),
  CHECK((status='failed')=(problem IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX erp_channel_sale_failed ON erp_channel_sale(org_id,created_at) WHERE status='failed';
--> statement-breakpoint
ALTER TABLE erp_bill ADD COLUMN channel text NOT NULL DEFAULT 'counter' CHECK(channel IN ('counter','website'));
--> statement-breakpoint
ALTER TABLE erp_channel ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_channel FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_channel USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
ALTER TABLE erp_channel_sale ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_channel_sale FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_channel_sale USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_channel FROM mba_app;
--> statement-breakpoint
REVOKE ALL ON erp_channel_sale FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_channel TO mba_app;
--> statement-breakpoint
GRANT UPDATE(site_id,active,updated_at,updated_by,version) ON erp_channel TO mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_channel_sale TO mba_app;
--> statement-breakpoint
GRANT UPDATE(status,bill_id,problem,attempts,updated_at,updated_by,version) ON erp_channel_sale TO mba_app;
