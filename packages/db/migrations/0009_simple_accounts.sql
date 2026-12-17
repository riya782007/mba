-- One sign-up = one shop. The shop row keeps the few details asked at onboarding,
-- and the owner console can suspend a shop without deleting anything.
ALTER TABLE public.organization
  ADD COLUMN business_kind text,
  ADD COLUMN city text,
  ADD COLUMN phone text,
  ADD COLUMN suspended_at timestamptz,
  ADD COLUMN suspended_note text;
--> statement-breakpoint
ALTER TABLE public.organization
  ADD CONSTRAINT organization_business_kind CHECK (business_kind IS NULL OR business_kind IN ('retailer','wholesaler','manufacturer','other')),
  ADD CONSTRAINT organization_city_length CHECK (city IS NULL OR char_length(city) BETWEEN 1 AND 60),
  ADD CONSTRAINT organization_phone_format CHECK (phone IS NULL OR phone ~ '^[6-9][0-9]{9}$'),
  ADD CONSTRAINT organization_suspended_note_length CHECK (suspended_note IS NULL OR char_length(suspended_note) <= 200);
--> statement-breakpoint
-- Only the definer function below reads other users' sign-in events.
CREATE POLICY "security_event_definer_read" ON "user_security_event" AS PERMISSIVE FOR SELECT TO "mba_migrator" USING (true);
--> statement-breakpoint
-- Every signed-up account, newest first, for platform admins only.
-- Accounts that have not set up a shop yet appear with a null shop_id.
CREATE FUNCTION nej_accounts()
RETURNS TABLE(user_id uuid, email text, full_name text, joined timestamptz, last_sign_in timestamptz, sign_ins bigint, shop_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT u.id, u.email::text, u.full_name, u.created_at,
  (SELECT max(e.created_at) FROM public.user_security_event e WHERE e.user_id=u.id AND e.event_type='sign_in'),
  (SELECT count(*) FROM public.user_security_event e WHERE e.user_id=u.id AND e.event_type='sign_in'),
  (SELECT m.org_id FROM public.org_member m JOIN public.organization o ON o.id=m.org_id
    WHERE m.user_id=u.id AND m.role='owner' AND o.deleted_at IS NULL ORDER BY o.created_at, o.id LIMIT 1)
 FROM public.app_user u
 WHERE u.deleted_at IS NULL AND EXISTS (
  SELECT 1 FROM public.platform_admin a
  WHERE a.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid AND a.revoked_at IS NULL)
 ORDER BY u.created_at DESC, u.id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION nej_accounts() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION nej_accounts() TO mba_app;
--> statement-breakpoint
-- The account's own shop, read before any tenant is chosen (sign-up routing).
CREATE FUNCTION nej_my_shop() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT m.org_id FROM public.org_member m JOIN public.organization o ON o.id=m.org_id
 WHERE m.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid AND m.role='owner' AND o.deleted_at IS NULL
 ORDER BY o.created_at, o.id LIMIT 1
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION nej_my_shop() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION nej_my_shop() TO mba_app;
