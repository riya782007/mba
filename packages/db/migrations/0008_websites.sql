CREATE TABLE website (
  retail boolean NOT NULL DEFAULT false, trade boolean NOT NULL DEFAULT false,
  theme jsonb NOT NULL, shipping_paise bigint NOT NULL DEFAULT 8000 CHECK(shipping_paise>=0),
  minimum_paise bigint NOT NULL DEFAULT 300000 CHECK(minimum_paise>=0),
  revision bigint NOT NULL DEFAULT 1, payment_account text
);
CREATE TABLE website_key (
  encrypted_credentials bytea NOT NULL, key_version int NOT NULL, retired_at timestamptz
);
CREATE TABLE website_listing (
  product_id uuid NOT NULL, retail boolean NOT NULL DEFAULT false, trade boolean NOT NULL DEFAULT false
);
CREATE TABLE website_host (
  hostname text NOT NULL CHECK(hostname=lower(hostname)), shop_id uuid NOT NULL REFERENCES organization(id),
  channel text NOT NULL CHECK(channel IN ('retail','trade','both')),
  state text NOT NULL CHECK(state IN ('waiting','verified','ssl','live','removing','removed')),
  expected jsonb, observed jsonb, check_at timestamptz, deadline timestamptz
);
CREATE TABLE website_ticket (
  host_id uuid NOT NULL, diagnostics jsonb NOT NULL, closed_at timestamptz
);
CREATE TABLE website_dealer (
  user_id uuid NOT NULL REFERENCES app_user(id), application jsonb NOT NULL,
  state text NOT NULL CHECK(state IN ('pending','approved','declined','revoked'))
);
CREATE TABLE website_quote (
  dealer_id uuid NOT NULL, snapshot jsonb NOT NULL, state text NOT NULL
);
CREATE TABLE website_share (
  token_hash bytea NOT NULL, selection jsonb NOT NULL, expires_at timestamptz NOT NULL, revoked_at timestamptz,
  config jsonb NOT NULL DEFAULT '{}', views bigint NOT NULL DEFAULT 0 CHECK(views>=0)
);
CREATE TABLE website_order (
  request_key uuid NOT NULL, request_hash bytea NOT NULL, tracking_hash bytea NOT NULL,
  key_id uuid NOT NULL, provider_order text, bill_id uuid,
  amount_paise bigint NOT NULL CHECK(amount_paise>0), currency text NOT NULL CHECK(currency='INR'),
  snapshot jsonb NOT NULL, destination bytea NOT NULL, expires_at timestamptz NOT NULL,
  state text NOT NULL CHECK(state IN ('creating','unpaid','paid','shortage','accepted','refund_due','refunded','review'))
);
CREATE TABLE website_line (
  order_id uuid NOT NULL, variant_id uuid NOT NULL, pieces int NOT NULL CHECK(pieces>0),
  unit_paise bigint NOT NULL CHECK(unit_paise>0)
);
CREATE TABLE website_event (
  event_key text NOT NULL, order_id uuid, provider_ref text NOT NULL,
  kind text NOT NULL, amount_paise bigint NOT NULL CHECK(amount_paise>=0), digest bytea NOT NULL
);
CREATE TABLE website_cache (
  generation bigint NOT NULL, items jsonb NOT NULL
);
CREATE TABLE website_page (
  slug text NOT NULL CHECK(slug=lower(slug)),
  platform text NOT NULL CHECK(platform IN ('instagram','facebook','youtube','pinterest','snapchat','google','x','linkedin','bio')),
  active boolean NOT NULL DEFAULT false,
  config jsonb NOT NULL
);
CREATE TABLE website_attribution (
  page_slug text NOT NULL,
  source text NOT NULL,
  medium text NOT NULL,
  campaign text NOT NULL,
  event_kind text NOT NULL CHECK(event_kind IN ('view','bag','checkout')),
  day date NOT NULL DEFAULT CURRENT_DATE,
  hits bigint NOT NULL DEFAULT 1 CHECK(hits>0)
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['website','website_key','website_listing','website_host',
    'website_ticket','website_dealer','website_quote','website_share','website_order',
    'website_line','website_event','website_cache','website_page','website_attribution'] LOOP
    EXECUTE format('ALTER TABLE %I ADD id uuid PRIMARY KEY, ADD org_id uuid NOT NULL REFERENCES organization(id),
      ADD created_at timestamptz NOT NULL DEFAULT now(), ADD created_by uuid REFERENCES app_user(id),
      ADD updated_at timestamptz NOT NULL DEFAULT now(), ADD updated_by uuid REFERENCES app_user(id),
      ADD version int NOT NULL DEFAULT 1 CHECK(version>0), ADD UNIQUE(org_id,id)',t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format($p$CREATE POLICY tenant_scope ON %I
      USING(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
      WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC, mba_app',t);
    EXECUTE format('GRANT SELECT,INSERT ON %I TO mba_app',t);
  END LOOP;
END $$;
ALTER TABLE website ADD UNIQUE(org_id);
CREATE UNIQUE INDEX website_key_current ON website_key(org_id) WHERE retired_at IS NULL;
ALTER TABLE website_listing ADD UNIQUE(org_id,product_id),
  ADD FOREIGN KEY(org_id,product_id) REFERENCES product(org_id,id);
ALTER TABLE website_host ADD UNIQUE(org_id,hostname);
CREATE INDEX website_due ON website_host(org_id,check_at) WHERE check_at IS NOT NULL;
ALTER TABLE website_ticket ADD FOREIGN KEY(org_id,host_id) REFERENCES website_host(org_id,id);
CREATE UNIQUE INDEX website_help ON website_ticket(org_id,host_id) WHERE closed_at IS NULL;
ALTER TABLE website_dealer ADD UNIQUE(org_id,user_id);
ALTER TABLE website_quote ADD FOREIGN KEY(org_id,dealer_id) REFERENCES website_dealer(org_id,id);
ALTER TABLE website_share ADD UNIQUE(org_id,token_hash);
ALTER TABLE website_order ADD UNIQUE(org_id,request_key), ADD UNIQUE(org_id,tracking_hash),
  ADD UNIQUE(org_id,provider_order), ADD UNIQUE(org_id,bill_id),
  ADD FOREIGN KEY(org_id,bill_id) REFERENCES bill(org_id,id),
  ADD FOREIGN KEY(org_id,key_id) REFERENCES website_key(org_id,id);
CREATE INDEX website_queue ON website_order(org_id,state,created_at);
ALTER TABLE website_line ADD UNIQUE(org_id,order_id,variant_id),
  ADD FOREIGN KEY(org_id,order_id) REFERENCES website_order(org_id,id),
  ADD FOREIGN KEY(org_id,variant_id) REFERENCES variant(org_id,id);
ALTER TABLE website_event ADD UNIQUE(org_id,event_key),
  ADD FOREIGN KEY(org_id,order_id) REFERENCES website_order(org_id,id);
CREATE UNIQUE INDEX website_capture ON website_event(org_id,provider_ref) WHERE kind='captured';

ALTER TABLE website_cache ADD UNIQUE(org_id);
ALTER TABLE website_host ADD COLUMN managed boolean NOT NULL DEFAULT false;
ALTER TABLE website_quote ADD CHECK(state IN ('new','answered','closed'));
ALTER TABLE website_order ADD CHECK(state<>'accepted' OR bill_id IS NOT NULL);
CREATE INDEX website_events ON website_event(org_id,order_id,kind);
GRANT UPDATE(theme,retail,trade,shipping_paise,minimum_paise,revision,payment_account,version,updated_at,updated_by) ON website TO mba_app;
GRANT UPDATE(retired_at) ON website_key TO mba_app;
GRANT UPDATE(retail,trade,version,updated_at,updated_by) ON website_listing TO mba_app;
GRANT UPDATE(state,check_at,expected,observed,deadline,channel,updated_at,version) ON website_host TO mba_app;
GRANT UPDATE(closed_at) ON website_ticket TO mba_app;
GRANT UPDATE(state,version,updated_at,updated_by) ON website_dealer,website_quote TO mba_app;
GRANT UPDATE(revoked_at, views) ON website_share TO mba_app;
GRANT UPDATE(state,version,bill_id,provider_order,updated_at,updated_by) ON website_order TO mba_app;
GRANT UPDATE(generation,items,updated_at) ON website_cache TO mba_app;
ALTER TABLE website_page ADD UNIQUE(org_id,slug);
ALTER TABLE website_attribution ADD UNIQUE(org_id,page_slug,source,medium,campaign,event_kind,day);
CREATE INDEX website_attribution_day ON website_attribution(org_id,day DESC);
GRANT UPDATE(platform,active,config,updated_at,updated_by,version),DELETE ON website_page TO mba_app;
GRANT UPDATE(hits,updated_at) ON website_attribution TO mba_app;

-- Invalidate on design edits, independently of the ten-minute stock refresh.
CREATE FUNCTION invalidate_website() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 UPDATE website SET revision=revision+1 WHERE org_id=coalesce(NEW.org_id,OLD.org_id);
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION invalidate_website() FROM PUBLIC;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['product','variant','website_listing','billing_settings'] LOOP
 EXECUTE format('CREATE TRIGGER refresh_site AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION invalidate_website()',t);
 END LOOP;
END $$;

-- A website sale must match the one paid order, even where the shop also has POS.
ALTER TABLE bill ADD website_order_id uuid, ADD UNIQUE(org_id,website_order_id),
 ADD FOREIGN KEY(org_id,website_order_id) REFERENCES website_order(org_id,id);
CREATE OR REPLACE FUNCTION sync_bill_stock() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid:=nullif(current_setting('app.user_id',true),'')::uuid;
 r record; code text; event text; movement uuid;
BEGIN
 IF NEW.org_id IS DISTINCT FROM nullif(current_setting('app.org_id',true),'')::uuid THEN RAISE insufficient_privilege; END IF;
 IF TG_OP='INSERT' AND NEW.website_order_id IS NOT NULL THEN
   IF NEW.state<>'final' OR NEW.kind NOT IN ('cash','gst') OR NEW.returned<>'{}' OR
    NOT EXISTS(SELECT FROM org_member WHERE org_id=NEW.org_id AND user_id=actor AND role='owner') OR
    NOT EXISTS(SELECT FROM website_order o JOIN website_event e ON e.org_id=o.org_id AND e.order_id=o.id
      WHERE o.org_id=NEW.org_id AND o.id=NEW.website_order_id AND o.state IN ('paid','shortage')
       AND o.bill_id IS NULL AND e.kind='captured' AND e.amount_paise=NEW.total AND o.amount_paise=NEW.total
       AND ((o.snapshot->'totals')-'lines'::text)=((NEW.snapshot->'totals')-'lines'::text) FOR UPDATE OF o)
   THEN RAISE insufficient_privilege; END IF;
   IF EXISTS(WITH expected AS (
     SELECT variant_id,pieces,unit_paise FROM website_line WHERE org_id=NEW.org_id AND order_id=NEW.website_order_id
   ), actual AS (
     SELECT (l->>'variant')::uuid variant_id,sum((l->>'pieces')::int) pieces,(l->>'rate')::bigint unit_paise
     FROM jsonb_array_elements(NEW.snapshot->'lines') l GROUP BY 1,3
   ) SELECT FROM expected FULL JOIN actual USING(variant_id,unit_paise) WHERE expected.pieces IS DISTINCT FROM actual.pieces)
   THEN RAISE EXCEPTION 'INVALID_WEBSITE_SALE'; END IF;
 ELSIF NOT (session_user='mba_system' AND NEW.state='expired' AND OLD.state='held' AND NEW.kind='estimate') THEN
   IF NOT EXISTS(SELECT FROM org_member WHERE org_id=NEW.org_id AND user_id=actor)
   OR NOT EXISTS(SELECT FROM shop_entitlement WHERE org_id=NEW.org_id AND feature='billing' AND revoked_at IS NULL AND starts_at<=now() AND ends_at>now())
   THEN RAISE insufficient_privilege; END IF;
 END IF;
 IF TG_OP='UPDATE' AND (
    OLD.state IN ('void','converted','expired') OR
    (OLD.state='final' AND (NEW.state NOT IN ('final','void') OR
      (NEW.snapshot,NEW.total,NEW.customer_id) IS DISTINCT FROM (OLD.snapshot,OLD.total,OLD.customer_id)))
 ) THEN RAISE EXCEPTION 'IMMUTABLE_BILL'; END IF;
 IF NEW.state IN ('held','final') AND (coalesce(jsonb_array_length(NEW.snapshot->'lines'),0)=0 OR
 EXISTS(SELECT FROM jsonb_array_elements(NEW.snapshot->'lines') WITH ORDINALITY a(l,n)
  WHERE coalesce((l->>'pieces')::int,0)<=0 OR coalesce((NEW.returned->>((n-1)::text))::int,0)
    NOT BETWEEN coalesce((OLD.returned->>((n-1)::text))::int,0) AND (l->>'pieces')::int)) THEN RAISE EXCEPTION 'INVALID_QUANTITY'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.org_id::text,1));
 FOR r IN SELECT * FROM bill_drift WHERE org_id=NEW.org_id AND bill_id=NEW.id
  ORDER BY difference<0,variant_id,rack_id LOOP
  UPDATE stock SET pieces=pieces+r.difference,version=version+1,updated_at=now(),updated_by=actor
    WHERE org_id=NEW.org_id AND variant_id=r.variant_id AND rack_id=r.rack_id AND pieces+r.difference>=0;
  IF NOT FOUND THEN RAISE EXCEPTION 'STOCK_SHORT'; END IF;
  SELECT sku INTO STRICT code FROM variant WHERE org_id=NEW.org_id AND id=r.variant_id;
  event:=CASE WHEN r.held THEN CASE WHEN r.difference<0 THEN 'reserve' ELSE 'release' END
     WHEN r.difference<0 THEN 'sale' WHEN NEW.state='void' THEN 'cancel' ELSE 'return' END;
  -- PostgreSQL 16 has no native v7. Supply the millisecond prefix and retain the random variant bits.
  movement:=(lpad(to_hex(floor(extract(epoch from clock_timestamp())*1000)::bigint),12,'0')||'7'||substr(replace(gen_random_uuid()::text,'-',''),14))::uuid;
  INSERT INTO stock_movement(id,org_id,created_by,variant_id,rack_id,bill_id,sku,delta,kind)
    VALUES(movement,NEW.org_id,actor,r.variant_id,r.rack_id,NEW.id,code,r.difference,event);
 END LOOP;
 RETURN NEW;
END $$;
