-- Bill before stock (owner, 31 Dec): a shop that starts billing before entering its
-- stock must not be stopped at the counter. Finished counter sales may take a rack
-- below zero; never-stocked items sell from the shop's "~UNASSIGNED" rack. Online
-- orders and estimate holds still need real stock. The owner settles a shortfall by
-- moving received stock into the short rack (owner-only in the API).
ALTER TABLE stock DROP CONSTRAINT IF EXISTS stock_pieces_check;
--> statement-breakpoint
-- Every other path keeps the floor: nothing but a counter sale may take a rack lower
-- once it is at or below zero. Receipts and the owner's settling move only add.
CREATE FUNCTION stock_floor() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.pieces<0 AND (TG_OP='INSERT' OR NEW.pieces<OLD.pieces)
    AND coalesce(current_setting('app.counter_sale',true),'')<>'on' THEN
   RAISE EXCEPTION 'STOCK_SHORT';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER trg_stock_floor BEFORE INSERT OR UPDATE OF pieces ON stock
 FOR EACH ROW EXECUTE FUNCTION stock_floor();
--> statement-breakpoint
CREATE FUNCTION unassigned_rack(org uuid) RETURNS uuid LANGUAGE sql IMMUTABLE PARALLEL SAFE
 AS $$ SELECT (substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12))::uuid
   FROM md5('newvora-unassigned-rack:'||org::text) h $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION unassigned_rack(uuid) TO mba_app;
--> statement-breakpoint
CREATE OR REPLACE VIEW stock_integrity WITH (security_invoker=true) AS
 SELECT org_id,variant_id,rack_id FROM stock FULL JOIN
 (SELECT org_id,variant_id,rack_id,sum(delta) AS recorded FROM stock_movement GROUP BY 1,2,3) m
 USING(org_id,variant_id,rack_id) WHERE pieces IS NULL OR pieces<>coalesce(recorded,0);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sync_bill_stock() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid:=nullif(current_setting('app.user_id',true),'')::uuid;
 r record; code text; event text; movement uuid; counter boolean;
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
  -- A finished counter sale never stops for missing stock (owner, 31 Dec, as in Rungnna):
  -- the rack may go below zero and the owner settles it later. Holds, online orders and
  -- everything else keep the old rule.
  -- A backorder or online order confirmed later is not a counter sale: it waits for stock.
  counter:=NEW.state='final' AND NEW.website_order_id IS NULL AND NOT r.held
    AND NEW.kind IN ('cash','gst','estimate','order')
    AND coalesce(NEW.snapshot->>'mode','') NOT IN ('backorder','online');
  PERFORM set_config('app.counter_sale',CASE WHEN counter THEN 'on' ELSE '' END,true);
  UPDATE stock SET pieces=pieces+r.difference,version=version+1,updated_at=now(),updated_by=actor
    WHERE org_id=NEW.org_id AND variant_id=r.variant_id AND rack_id=r.rack_id
      AND (pieces+r.difference>=0 OR (counter AND r.difference<0));
  IF NOT FOUND THEN
    -- An item never stocked sells from the shop's own "no rack yet" place.
    IF counter AND r.difference<0 AND r.rack_id=unassigned_rack(NEW.org_id)
       AND NOT EXISTS(SELECT FROM stock WHERE org_id=NEW.org_id AND variant_id=r.variant_id AND rack_id=r.rack_id) THEN
      INSERT INTO rack(id,org_id,code,created_by) VALUES(r.rack_id,NEW.org_id,'~UNASSIGNED',actor) ON CONFLICT DO NOTHING;
      INSERT INTO stock(id,org_id,created_by,variant_id,rack_id,pieces)
        VALUES((lpad(to_hex(floor(extract(epoch from clock_timestamp())*1000)::bigint),12,'0')||'7'||substr(replace(gen_random_uuid()::text,'-',''),14))::uuid,
          NEW.org_id,actor,r.variant_id,r.rack_id,r.difference);
    ELSE RAISE EXCEPTION 'STOCK_SHORT'; END IF;
  END IF;
  PERFORM set_config('app.counter_sale','',true);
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
