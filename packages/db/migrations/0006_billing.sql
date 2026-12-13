-- P2 appends to the P1 movement history. No purchase rows are rewritten.
CREATE TABLE billing_settings (
  id uuid PRIMARY KEY, org_id uuid NOT NULL REFERENCES organization(id),
  created_by uuid REFERENCES app_user(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id), updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1 CHECK(version>0), UNIQUE(org_id,id),
  config jsonb NOT NULL, UNIQUE(org_id)
);
CREATE TABLE billing_customer (
  id uuid PRIMARY KEY, org_id uuid NOT NULL REFERENCES organization(id),
  created_by uuid REFERENCES app_user(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id), updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1 CHECK(version>0), UNIQUE(org_id,id),
  name text NOT NULL, phone text NOT NULL DEFAULT '', address text NOT NULL DEFAULT '', gstin text NOT NULL DEFAULT '', state text NOT NULL DEFAULT ''
);
CREATE TABLE bill_series (
  id uuid PRIMARY KEY, org_id uuid NOT NULL REFERENCES organization(id),
  created_by uuid REFERENCES app_user(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id), updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1 CHECK(version>0), UNIQUE(org_id,id),
  series text NOT NULL, next_no bigint NOT NULL CHECK(next_no>0), UNIQUE(org_id,series)
);
CREATE TABLE bill (
  id uuid PRIMARY KEY, org_id uuid NOT NULL REFERENCES organization(id),
  created_by uuid REFERENCES app_user(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id), updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1 CHECK(version>0), UNIQUE(org_id,id),
  kind text NOT NULL CHECK(kind IN ('estimate','order','cash','gst','openReturn','return')),
  state text NOT NULL CHECK(state IN ('draft','held','backorder','final','void','converted','denied','expired')),
  number text NOT NULL, snapshot jsonb NOT NULL, customer_id uuid, source_id uuid,
  returned jsonb NOT NULL DEFAULT '{}', dispatch jsonb, expires_at timestamptz,
  total bigint NOT NULL DEFAULT 0 CHECK(total>=0), reason text, bill_date date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date),
  UNIQUE(org_id,number), FOREIGN KEY(org_id,customer_id) REFERENCES billing_customer(org_id,id),
  FOREIGN KEY(org_id,source_id) REFERENCES bill(org_id,id)
);
CREATE TABLE billing_entry (
  id uuid PRIMARY KEY, org_id uuid NOT NULL REFERENCES organization(id),
  created_by uuid REFERENCES app_user(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id), updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1 CHECK(version>0), UNIQUE(org_id,id),
  operation_id uuid NOT NULL, bill_id uuid, customer_id uuid, account text NOT NULL,
  amount bigint NOT NULL CHECK(amount<>0), kind text NOT NULL CHECK(kind IN ('sale','receipt','return','refund','cancel','apply','transfer','writeOff','debit')),
  note text NOT NULL DEFAULT '', FOREIGN KEY(org_id,bill_id) REFERENCES bill(org_id,id),
  FOREIGN KEY(org_id,customer_id) REFERENCES billing_customer(org_id,id)
);
CREATE TABLE billing_operation (
  id uuid PRIMARY KEY, org_id uuid NOT NULL REFERENCES organization(id),
  created_by uuid REFERENCES app_user(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id), updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1 CHECK(version>0), UNIQUE(org_id,id),
  operation_id uuid NOT NULL, request_hash text NOT NULL, result jsonb NOT NULL, UNIQUE(org_id,operation_id)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['billing_settings','billing_customer','bill_series','bill','billing_entry','billing_operation'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=nullif(current_setting('app.org_id',true),'')::uuid)
   WITH CHECK(org_id=nullif(current_setting('app.org_id',true),'')::uuid)$p$,t);
  EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
  EXECUTE format('GRANT SELECT,INSERT ON %I TO mba_app',t);
 END LOOP;
END $$;
GRANT UPDATE(config,version,updated_by,updated_at) ON billing_settings TO mba_app;
GRANT UPDATE(next_no,version,updated_by,updated_at) ON bill_series TO mba_app;
GRANT UPDATE(state,snapshot,total,customer_id,expires_at,returned,dispatch,reason,version,updated_by,updated_at) ON bill TO mba_app;
GRANT SELECT, UPDATE(state,version,updated_at,updated_by) ON bill TO mba_system;

CREATE INDEX bill_time ON bill(org_id,created_at DESC,id DESC);
CREATE INDEX bill_party ON bill(org_id,customer_id,created_at,id);
CREATE INDEX hold_expiry ON bill(expires_at) WHERE state='held' AND kind='estimate';
CREATE INDEX entry_doc ON billing_entry(org_id,bill_id);
CREATE INDEX entry_party ON billing_entry(org_id,customer_id,created_at,id);
CREATE UNIQUE INDEX customer_phone ON billing_customer(org_id,phone) WHERE phone<>'';
-- Each immutable entry transfers the exact same amount between the party and a named account.
CREATE VIEW billing_journal WITH (security_invoker=true) AS
 SELECT org_id,id,account, -amount AS signed_paise FROM billing_entry
 UNION ALL SELECT org_id,id,'receivable',amount FROM billing_entry;
ALTER TABLE stock_movement ALTER COLUMN line_id DROP NOT NULL,
 DROP CONSTRAINT stock_movement_delta_check,
 ADD COLUMN bill_id uuid, ADD COLUMN kind text NOT NULL DEFAULT 'purchase',
 ADD FOREIGN KEY(org_id,bill_id) REFERENCES bill(org_id,id),
 ADD CONSTRAINT movement_source CHECK (
   (line_id IS NOT NULL AND bill_id IS NULL AND kind='purchase' AND delta>0)
   OR (line_id IS NULL AND bill_id IS NOT NULL AND
    ((kind IN ('reserve','sale') AND delta<0) OR (kind IN ('release','return','cancel') AND delta>0))));
CREATE INDEX movement_bill ON stock_movement(org_id,bill_id,variant_id,rack_id);
CREATE INDEX movement_rack ON stock_movement(org_id,variant_id,rack_id);
-- Keep two balances. Confirming a hold releases sellable units before selling them.
CREATE VIEW bill_targets WITH (security_invoker=true) AS
 SELECT b.org_id,b.id AS bill_id,(l->>'variant')::uuid AS variant_id,(l->>'rack')::uuid AS rack_id,
 b.state='held' AS held, sum(CASE WHEN b.kind='openReturn' THEN (l->>'pieces')::int
 ELSE -(l->>'pieces')::int + coalesce((b.returned->>((n-1)::text))::int,0) END)::int AS target
 FROM bill b CROSS JOIN LATERAL jsonb_array_elements(b.snapshot->'lines') WITH ORDINALITY a(l,n)
 WHERE b.state IN ('held','final') AND b.kind<>'return'
 GROUP BY 1,2,3,4,5;
CREATE VIEW bill_drift WITH (security_invoker=true) AS
 WITH moves AS (
 SELECT org_id,bill_id,variant_id,rack_id,kind IN ('reserve','release') AS held,sum(delta)::int AS moved
 FROM stock_movement WHERE bill_id IS NOT NULL GROUP BY 1,2,3,4,5)
 SELECT org_id,bill_id,variant_id,rack_id,held,coalesce(target,0)-coalesce(moved,0) AS difference
 FROM bill_targets FULL JOIN moves USING(org_id,bill_id,variant_id,rack_id,held)
 WHERE coalesce(target,0)<>coalesce(moved,0);

CREATE FUNCTION sync_bill_stock() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid:=nullif(current_setting('app.user_id',true),'')::uuid;
 r record; code text; event text; movement uuid;
BEGIN
 IF NEW.org_id IS DISTINCT FROM nullif(current_setting('app.org_id',true),'')::uuid THEN RAISE insufficient_privilege; END IF;
 IF NOT (session_user='mba_system' AND NEW.state='expired' AND OLD.state='held' AND NEW.kind='estimate') THEN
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
REVOKE ALL ON FUNCTION sync_bill_stock() FROM PUBLIC;
CREATE TRIGGER trg_order_items_resync_hold AFTER INSERT OR UPDATE OF state,snapshot,returned ON bill
 FOR EACH ROW EXECUTE FUNCTION sync_bill_stock();

CREATE VIEW stock_integrity WITH (security_invoker=true) AS
 SELECT org_id,variant_id,rack_id FROM stock FULL JOIN
 (SELECT org_id,variant_id,rack_id,sum(delta) AS recorded FROM stock_movement GROUP BY 1,2,3) m
 USING(org_id,variant_id,rack_id) WHERE pieces IS NULL OR pieces<>coalesce(recorded,0) OR pieces<0;
CREATE VIEW estimate_hold_integrity WITH (security_invoker=true) AS
 SELECT d.* FROM bill_drift d JOIN bill b ON b.org_id=d.org_id AND b.id=d.bill_id WHERE b.kind='estimate';
CREATE VIEW order_hold_integrity WITH (security_invoker=true) AS SELECT * FROM bill_drift WHERE held;
CREATE VIEW order_stock_integrity WITH (security_invoker=true) AS SELECT * FROM bill_drift WHERE NOT held;
CREATE VIEW held_order_sync_integrity WITH (security_invoker=true) AS
 SELECT d.* FROM bill_drift d JOIN bill b ON b.org_id=d.org_id AND b.id=d.bill_id WHERE b.state='held';
CREATE VIEW system_integrity WITH (security_invoker=true) AS
 SELECT org_id,'stock' AS fault,variant_id AS id FROM stock_integrity
 UNION ALL SELECT org_id,'bill',bill_id FROM bill_drift;
GRANT SELECT ON billing_journal,bill_targets,bill_drift,stock_integrity,estimate_hold_integrity,order_hold_integrity,order_stock_integrity,held_order_sync_integrity,system_integrity TO mba_app;
