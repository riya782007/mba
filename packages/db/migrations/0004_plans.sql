CREATE TYPE feature AS ENUM ('ai_labels','billing','catalogue_stock','website_retail','website_trade');
CREATE TYPE plan_code AS ENUM ('labels','labels_billing','combo','website','build');
CREATE TABLE platform_admin (user_id uuid NOT NULL REFERENCES app_user(id), revoked_at timestamptz);
CREATE TABLE plan (code plan_code NOT NULL,net_paise bigint NOT NULL CHECK(net_paise BETWEEN 1 AND 999999999),
 currency text NOT NULL DEFAULT 'INR' CHECK(currency='INR'), gst_percent int NOT NULL DEFAULT 18 CHECK(gst_percent=18),provider_plan_id text);
CREATE TABLE shop_entitlement (
 feature feature NOT NULL,source text NOT NULL CHECK(source IN ('trial','grant','plan')),
 starts_at timestamptz NOT NULL DEFAULT now(),ends_at timestamptz NOT NULL,
 granted_by uuid REFERENCES app_user(id), note text, origin uuid, revoked_at timestamptz, expired_at timestamptz,
 CHECK(ends_at>starts_at));
-- Newvora owns its subscription records, including manual and one-time receipts.
CREATE TABLE subscription (
 shop_id uuid NOT NULL REFERENCES organization(id),code plan_code NOT NULL,
 amount bigint NOT NULL CHECK(amount>0),currency text NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
 method text NOT NULL DEFAULT 'razorpay' CHECK(method IN ('razorpay','cash','bank')),
 status text NOT NULL DEFAULT 'creating',provider_id text, provider_plan_id text,
 next_code plan_code,next_provider_id text,next_amount bigint,
 period_end timestamptz, access_end timestamptz, event_at bigint, invoice_id text, checkout_url text);
CREATE TABLE razorpay_event (event_id text NOT NULL,kind text NOT NULL,raw bytea NOT NULL,subscription_id uuid);
CREATE TABLE lead (shop_name text NOT NULL,area text,phone text NOT NULL,status text NOT NULL DEFAULT 'called'
 CHECK(status IN ('called','meeting','trial','paying','lost')),follow_up date,notes text);
CREATE TABLE usage_event (metric text NOT NULL,provider text,units bigint NOT NULL CHECK(units>=0),cost_paise bigint,currency text DEFAULT 'INR' CHECK(currency='INR'));
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['platform_admin','plan','shop_entitlement','subscription','razorpay_event','lead','usage_event'] LOOP
 EXECUTE format('ALTER TABLE %I ADD COLUMN id uuid PRIMARY KEY, ADD COLUMN org_id uuid NOT NULL REFERENCES organization(id),
 ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN created_by uuid REFERENCES app_user(id),
 ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN updated_by uuid REFERENCES app_user(id),
 ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK(version>0), ADD UNIQUE(org_id,id)',t);
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
 EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
 EXECUTE format('GRANT SELECT ON %I TO mba_app',t);
 IF t<>'platform_admin' THEN EXECUTE format('GRANT INSERT ON %I TO mba_app',t); END IF;
 END LOOP;
END $$;
ALTER TABLE platform_admin ADD UNIQUE(org_id,user_id);
ALTER TABLE plan ADD UNIQUE(org_id,code,version);
ALTER TABLE subscription ADD UNIQUE(org_id,provider_id);
ALTER TABLE razorpay_event ADD UNIQUE(org_id,event_id);
ALTER TABLE razorpay_event ADD FOREIGN KEY(org_id,subscription_id) REFERENCES subscription(org_id,id);
CREATE UNIQUE INDEX active_subscription ON subscription(org_id,shop_id,(CASE WHEN code='website' THEN 'website' WHEN code='build' THEN 'build' ELSE 'base' END))
 WHERE status NOT IN ('cancelled','completed','expired','failed');
CREATE UNIQUE INDEX entitlement_origin ON shop_entitlement(org_id,feature,origin);
CREATE INDEX access_lookup ON shop_entitlement(org_id,feature,ends_at);
GRANT UPDATE(ends_at,revoked_at,expired_at,updated_by,updated_at,version) ON shop_entitlement TO mba_app;
GRANT UPDATE(status,provider_id,period_end,access_end,event_at,invoice_id,checkout_url,next_code,next_amount,next_provider_id,code,provider_plan_id,amount,updated_at,updated_by,version) ON subscription TO mba_app;
GRANT UPDATE(shop_name,phone,area,status,follow_up,notes,updated_at,updated_by,version) ON lead TO mba_app;
GRANT SELECT,UPDATE(expired_at,version,updated_at) ON shop_entitlement TO mba_system;
-- Discover identifiers only. Staff still enter a tenant transaction for shop data.
CREATE FUNCTION nej_shops() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,public AS $$
 SELECT o.id FROM public.organization o WHERE o.deleted_at IS NULL AND EXISTS (
 SELECT 1 FROM public.platform_admin a WHERE a.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
 AND a.revoked_at IS NULL AND o.id<>a.org_id) ORDER BY o.id
$$;
REVOKE ALL ON FUNCTION nej_shops() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nej_shops() TO mba_app;
