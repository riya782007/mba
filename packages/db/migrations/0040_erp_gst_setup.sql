-- GST set-up for shops beyond clothing and footwear, and for shops that are
-- not regular GST taxpayers.
--
-- 1. Each company unit says how it is registered: regular (charges GST on a
--    tax invoice), composition (pays tax itself, issues a bill of supply and
--    may not collect GST) or none (not registered, bill of supply, no GST).
--    Existing units stay regular, so nothing changes for them.
ALTER TABLE erp_org_unit ADD COLUMN gst_scheme text NOT NULL DEFAULT 'regular'
  CHECK(gst_scheme IN ('regular','composition','none'));
--> statement-breakpoint
GRANT UPDATE(gst_scheme) ON erp_org_unit TO mba_app;
--> statement-breakpoint
-- 2. The shop's own GST rates per HSN (or HSN prefix), from a date. A flat
--    rate, or a lower rate up to a value per piece and a higher one above it
--    (as for clothing). Insert-only: a change is a new rate from a later date.
CREATE TABLE erp_gst_rate (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  hsn text NOT NULL CHECK(hsn ~ '^[0-9]{2}([0-9]{2}){0,3}$'),
  valid_from date NOT NULL,
  rate_bp int NOT NULL CHECK(rate_bp BETWEEN 0 AND 4000),
  up_to bigint CHECK(up_to>0),
  rate_above_bp int CHECK(rate_above_bp BETWEEN 0 AND 4000),
  CHECK((up_to IS NULL)=(rate_above_bp IS NULL)),
  UNIQUE(org_id,hsn,valid_from)
);
--> statement-breakpoint
ALTER TABLE erp_gst_rate ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_gst_rate FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_gst_rate USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_gst_rate FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_gst_rate TO mba_app;
