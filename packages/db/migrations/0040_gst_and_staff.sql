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
--> statement-breakpoint
-- 3. Staff invitations. An owner or admin invites a person by email with a
--    role; when that person signs in with the same verified email they see
--    the invitation and join the shop. Invitations last seven days.
CREATE TABLE shop_invite (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  email citext NOT NULL CHECK(length(email) BETWEEN 3 AND 254),
  role text NOT NULL CHECK(role IN ('admin','manager','accountant','member','viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES app_user(id),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid REFERENCES app_user(id),
  revoked_at timestamptz,
  CHECK((accepted_at IS NULL)=(accepted_by IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX shop_invite_open ON shop_invite(org_id,email) WHERE accepted_at IS NULL AND revoked_at IS NULL;
--> statement-breakpoint
CREATE INDEX shop_invite_email ON shop_invite(email) WHERE accepted_at IS NULL AND revoked_at IS NULL;
--> statement-breakpoint
ALTER TABLE shop_invite ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE shop_invite FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON shop_invite TO mba_app USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY invite_definer_read ON shop_invite FOR SELECT TO mba_migrator USING (true);
--> statement-breakpoint
REVOKE ALL ON shop_invite FROM PUBLIC, mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON shop_invite TO mba_app;
--> statement-breakpoint
GRANT UPDATE(accepted_at,accepted_by,revoked_at) ON shop_invite TO mba_app;
--> statement-breakpoint
-- The signed-in person's open invitations, matched on their own verified
-- email. Fixed query; nothing the caller passes is used.
CREATE FUNCTION public.app_my_invites()
RETURNS TABLE (id uuid, org_id uuid, org_name text, role text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT i.id, i.org_id, o.name::text, i.role, i.expires_at
  FROM public.shop_invite AS i
  JOIN public.organization AS o ON o.id = i.org_id
  JOIN public.app_user AS u ON u.id = NULLIF(current_setting('app.user_id', true), '')::uuid
  WHERE i.email = u.email
    AND u.deleted_at IS NULL
    AND o.deleted_at IS NULL
    AND i.accepted_at IS NULL
    AND i.revoked_at IS NULL
    AND i.expires_at > now()
    AND NOT EXISTS (SELECT FROM public.org_member m WHERE m.org_id = i.org_id AND m.user_id = u.id)
  ORDER BY i.created_at
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_my_invites() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_my_invites() TO mba_app;
