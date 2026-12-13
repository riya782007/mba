CREATE TABLE catalogue_settings (
 id uuid PRIMARY KEY, org_id uuid NOT NULL REFERENCES organization(id),
 created_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES app_user(id),
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid REFERENCES app_user(id),
 version int NOT NULL DEFAULT 1 CHECK(version>0), UNIQUE(org_id,id),
 config jsonb NOT NULL, UNIQUE(org_id)
);
CREATE TABLE catalogue_operation (
 id uuid PRIMARY KEY, org_id uuid NOT NULL REFERENCES organization(id),
 created_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES app_user(id),
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid REFERENCES app_user(id),
 version int NOT NULL DEFAULT 1 CHECK(version>0), UNIQUE(org_id,id),
 operation_id uuid NOT NULL, request_hash text NOT NULL, action text NOT NULL,
 payload jsonb NOT NULL, result jsonb NOT NULL, UNIQUE(org_id,operation_id)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['catalogue_settings','catalogue_operation'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
 EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
 EXECUTE format('GRANT SELECT ON %I TO mba_app',t);
 END LOOP;
END $$;
ALTER TABLE product ADD details jsonb NOT NULL DEFAULT '{}', ADD visible boolean NOT NULL DEFAULT true,
 ADD hide_oos boolean NOT NULL DEFAULT false, ADD overrides jsonb NOT NULL DEFAULT '{}';
ALTER TABLE variant ADD pricing jsonb, ADD aliases jsonb NOT NULL DEFAULT '[]',
 ADD photo text, ADD size text NOT NULL DEFAULT '', ADD polish text NOT NULL DEFAULT '';
CREATE INDEX variant_page ON variant(org_id,id);
CREATE INDEX variant_codes ON variant USING gin(aliases);
CREATE INDEX catalogue_history ON catalogue_operation(org_id,action,created_at);
-- Preserve P1/P2 provenance. Only linked catalogue events can use the third branch.
-- Leave all existing movement rows untouched. Only future moves use the sequence.
CREATE SEQUENCE catalogue_movement_seq;
ALTER TABLE stock_movement ADD seq bigint;
ALTER TABLE stock_movement ALTER COLUMN seq SET DEFAULT nextval('catalogue_movement_seq'),

 ADD operation_id uuid, ADD receipt_line uuid, DROP CONSTRAINT movement_source,
 ADD FOREIGN KEY(org_id,operation_id) REFERENCES catalogue_operation(org_id,id),
 ADD FOREIGN KEY(org_id,receipt_line) REFERENCES purchase_line(org_id,id),
 ADD CONSTRAINT movement_source CHECK (
  (line_id IS NOT NULL AND bill_id IS NULL AND kind='purchase' AND delta>0)
  OR (line_id IS NULL AND bill_id IS NOT NULL AND operation_id IS NULL AND
    ((kind IN ('reserve','sale') AND delta<0) OR (kind IN ('release','return','cancel') AND delta>0)))
  OR (line_id IS NULL AND bill_id IS NULL AND operation_id IS NOT NULL AND delta<>0 AND
    (kind IN ('adjust','move','correction') OR (kind='opening' AND delta>0) OR (kind='supplier_return' AND delta<0))));
-- Legacy UUIDv7 events have a transaction timestamp. Releases precede debits
-- within a conversion. Negative cursors sort the legacy prefix before new IDs.
CREATE VIEW catalogue_stream WITH (security_invoker=true) AS
 SELECT m.*,seq AS ordinal FROM stock_movement m WHERE seq IS NOT NULL
 UNION ALL
 SELECT m.*,-row_number() OVER (PARTITION BY org_id ORDER BY created_at DESC,(delta<0) DESC,id DESC) AS ordinal
 FROM stock_movement m WHERE seq IS NULL;
GRANT SELECT ON catalogue_stream TO mba_app;
CREATE INDEX catalogue_ledger ON stock_movement(org_id,seq DESC);
CREATE INDEX receipt_debits ON stock_movement(org_id,receipt_line) WHERE receipt_line IS NOT NULL;
CREATE VIEW catalogue_positions WITH (security_invoker=true) AS
 SELECT s.org_id,s.variant_id,s.rack_id,s.pieces,s.version,
 coalesce(-sum(m.delta) FILTER(WHERE m.kind IN ('reserve','release')),0)::int AS held,max(m.created_at) AS last_move
 FROM stock s LEFT JOIN stock_movement m USING(org_id,variant_id,rack_id)
 GROUP BY s.id;
GRANT SELECT ON catalogue_positions TO mba_app;

-- A single transaction boundary for API commands, snapshots and both legs of a move.
CREATE FUNCTION post_catalogue(op uuid, k uuid, digest text, x jsonb, answer jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 tenant uuid:=nullif(current_setting('app.org_id',true),'')::uuid;
 actor uuid:=nullif(current_setting('app.user_id',true),'')::uuid;
 role_name text; rights jsonb; a text:=x->>'action'; required text;
 item jsonb; pid uuid; vendor uuid; v uuid; r uuid; delta_qty int; source_line uuid;
 revision int; seq_no bigint; idx int:=0; billed bigint:=0; value_paise bigint;
 old_version int; remaining int; code text; event text; held int; available bigint;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(tenant::text,1));
 SELECT m.role INTO role_name FROM org_member m JOIN organization o ON m.org_id=o.id
 WHERE m.org_id=tenant AND m.user_id=actor AND o.deleted_at IS NULL;
 SELECT version,config->'grants'->role_name INTO revision,rights FROM catalogue_settings WHERE org_id=tenant;
 rights:=coalesce(rights,'[]'::jsonb);
 IF role_name IS NULL OR NOT EXISTS(SELECT FROM shop_entitlement WHERE org_id=tenant AND feature='catalogue_stock'
   AND revoked_at IS NULL AND starts_at<=now() AND ends_at>now()) THEN RAISE insufficient_privilege; END IF;
 required:=CASE WHEN a IN ('create','rack','photo') THEN 'edit' WHEN a='adjust' THEN
   CASE WHEN x->>'mode' IN ('count','opening') THEN 'count' WHEN x->>'mode'='remove' OR (x->>'negative')::boolean THEN 'remove' ELSE 'add' END ELSE a END;
 IF role_name<>'owner' AND (a IN ('settings','cancel','openReturn') OR NOT rights ? 'read' OR NOT rights ? required
  OR (a='create' AND NOT rights ? 'price') OR (a IN ('purchase','supplierReturn') AND NOT rights ? 'cost')
  OR (a='purchase' AND jsonb_array_length(x->'payments')>0 AND NOT rights ? 'payment')) THEN RAISE insufficient_privilege; END IF;
 INSERT INTO catalogue_operation(id,org_id,created_by,operation_id,request_hash,action,payload,result)
 VALUES(op,tenant,actor,k,digest,a,x,answer);
 IF a='settings' THEN
  IF coalesce(revision,0) IS DISTINCT FROM (x->>'version')::int THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
  INSERT INTO catalogue_settings(id,org_id,created_by,config) VALUES(op,tenant,actor,x->'config')
  ON CONFLICT(org_id) DO UPDATE SET config=excluded.config,version=catalogue_settings.version+1,updated_at=now(),updated_by=actor;
 ELSIF a='rack' THEN
  INSERT INTO rack(id,org_id,created_by,code) VALUES(op,tenant,actor,x->>'code');
 ELSIF a='print' THEN
  SELECT id INTO STRICT v FROM variant WHERE org_id=tenant AND id=(x->>'variant')::uuid
   AND coalesce((pricing->>'rate')::bigint,rate_paise)=(x#>>'{job,p,rate}')::bigint;
  IF EXISTS(SELECT FROM shop_entitlement WHERE org_id=tenant AND feature='ai_labels' AND revoked_at IS NULL AND starts_at<=now() AND ends_at>now()) THEN
   IF role_name<>'owner' AND NOT EXISTS(SELECT FROM label_settings WHERE org_id=tenant AND config->'grants'->role_name ? 'labels.print') THEN RAISE insufficient_privilege; END IF;
   INSERT INTO print_job(id,org_id,created_by,counter,snapshot,total,state,confirmed,sent)
    VALUES(op,tenant,actor,x->>'counter',jsonb_build_array(x->'job'),(x->>'copies')::int,'ready',0,0);
  END IF;
 ELSIF a IN ('purchase','create') THEN
  INSERT INTO supplier(id,org_id,created_by,name,identity_key,defaults)
   VALUES(op,tenant,actor,x->>'supplier',x->>'supplierKey','{}')
   ON CONFLICT(org_id,identity_key) DO UPDATE SET updated_at=now(),updated_by=actor,version=supplier.version+1 RETURNING id INTO vendor;
  IF a='create' THEN
   pid:=(x->>'product')::uuid;
   IF pid IS NULL THEN
    pid:=(x->>'productId')::uuid;
    INSERT INTO product(id,org_id,created_by,supplier_id,article,identity_key,name,unit,details)
    VALUES(pid,tenant,actor,vendor,x->>'article',x->>'identity',x->>'name','piece',x->'details');
   ELSIF NOT EXISTS(SELECT FROM product WHERE org_id=tenant AND id=pid AND supplier_id=vendor) THEN RAISE EXCEPTION 'INVALID_PRODUCT'; END IF;
   INSERT INTO variant(id,org_id,created_by,product_id,sku,colour,size,polish,aliases,pack,cost_paise,rate_paise,pricing)
   VALUES(op,tenant,actor,pid,x->>'sku',x->>'colourKey',x->>'size',x->>'polish',x->'aliases',(x->>'pack')::int,0,(x->>'rate')::bigint,x->'pricing');
  ELSE
   INSERT INTO purchase_series(id,org_id,created_by,counter,next_no) VALUES(op,tenant,actor,'Manual',2)
    ON CONFLICT(org_id,counter) DO UPDATE SET next_no=purchase_series.next_no+1,version=purchase_series.version+1,updated_at=now(),updated_by=actor RETURNING next_no-1 INTO seq_no;
   INSERT INTO purchase(id,org_id,created_by,supplier_id,bill,bill_key,bill_date,counter,serial,goods_paise,tax_paise,freight_paise,payable_paise)
   VALUES(op,tenant,actor,vendor,x->>'bill',x->>'billKey',(x->>'date')::date,'Manual',seq_no,
    (x->>'goods')::bigint,(x->>'tax')::bigint,(x->>'packing')::bigint+(x->>'shipping')::bigint,(x->>'gross')::bigint);
  END IF;
 ELSIF a IN ('edit','visibility') THEN
  FOR item IN SELECT value FROM jsonb_array_elements(x->'targets') LOOP
   UPDATE variant SET version=version+1,updated_at=now(),updated_by=actor,
    aliases=CASE WHEN a='edit' THEN coalesce(x->'aliases',aliases) ELSE aliases END
    WHERE id=(item->>'id')::uuid AND org_id=tenant AND version=(item->>'version')::int RETURNING product_id INTO pid;
   IF NOT FOUND THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
   UPDATE product SET version=version+1,updated_at=now(),updated_by=actor,
    name=CASE WHEN a='edit' THEN coalesce(x->>'name',name) ELSE name END,
    details=CASE WHEN a='edit' THEN x->'details' ELSE details END,
    visible=CASE WHEN a='visibility' THEN (x->>'visible')::boolean ELSE visible END,
    hide_oos=CASE WHEN a='visibility' THEN (x->>'hideOos')::boolean ELSE hide_oos END WHERE org_id=tenant AND id=pid;
  END LOOP;
  -- A design edit through a sibling invalidates any older editor for this design.
  UPDATE variant SET version=version+1,updated_at=now(),updated_by=actor
   WHERE org_id=tenant AND product_id IN (SELECT product_id FROM variant WHERE org_id=tenant AND id IN
    (SELECT (j->>'id')::uuid FROM jsonb_array_elements(x->'targets') j))
   AND id NOT IN (SELECT (j->>'id')::uuid FROM jsonb_array_elements(x->'targets') j);
 ELSIF a='photo' THEN
  UPDATE variant SET photo=x->>'key',version=version+1,updated_at=now(),updated_by=actor
   WHERE org_id=tenant AND id=(x->>'variant')::uuid AND version=(x->>'version')::int;
  IF NOT FOUND THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
 ELSIF a='price' THEN
  IF x ? 'design' THEN
   UPDATE product SET overrides=x->'design',version=version+1,updated_at=now(),updated_by=actor WHERE org_id=tenant AND id=
    (SELECT product_id FROM variant WHERE org_id=tenant AND id=(x->>'variant')::uuid);
  END IF;
 ELSIF a NOT IN ('adjust','move','import','supplierReturn','openReturn','cancel') THEN RAISE insufficient_privilege;
 END IF;
 IF a IN ('settings','price') THEN
  FOR item IN SELECT value FROM jsonb_array_elements(x->'prices') LOOP
   UPDATE variant SET pricing=item->'pricing',version=version+1,updated_at=now(),updated_by=actor
    WHERE org_id=tenant AND id=(item->>'id')::uuid AND version=(item->>'version')::int
    AND (item#>>'{pricing,rate}')::bigint>0
    AND (least((item#>>'{pricing,wholesale}')::bigint,(item#>>'{pricing,rate}')::bigint)>=cost_paise
      OR (role_name='owner' AND (x->>'approveBelowCost')::boolean));
   IF NOT FOUND THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
  END LOOP;
 END IF;
 IF a IN ('purchase','move','adjust','import','cancel','supplierReturn','openReturn') THEN
  IF a<>'purchase' AND nullif(trim(x->>'reason'),'') IS NULL THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;
  IF a='purchase' AND ((answer->>'due')::bigint<0 OR
   (answer->>'due')::bigint IS DISTINCT FROM (x->>'gross')::bigint+(x->>'adjustment')::bigint-
   coalesce((SELECT sum((p->>'amount')::bigint) FROM jsonb_array_elements(x->'payments') p),0)) THEN RAISE EXCEPTION 'INVALID_TOTAL'; END IF;
  IF a='move' AND (jsonb_array_length(x->'steps')<>2 OR (x#>>'{steps,0,delta}')::int>=0 OR
    (x#>>'{steps,0,delta}')::int+(x#>>'{steps,1,delta}')::int<>0 OR
    (x#>>'{steps,0,variant}',x#>>'{steps,0,rack}')=(x#>>'{steps,1,variant}',x#>>'{steps,1,rack}')) THEN RAISE EXCEPTION 'INVALID_MOVE'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(x->'steps') LOOP
   idx:=idx+1;
   v:=(item->>'variant')::uuid; r:=(item->>'rack')::uuid; delta_qty:=(item->>'delta')::int;
   source_line:=NULL;
   SELECT sku INTO STRICT code FROM variant WHERE org_id=tenant AND id=v;
   SELECT version,pieces INTO old_version,available FROM stock WHERE org_id=tenant AND variant_id=v AND rack_id=r FOR UPDATE;
   available:=coalesce(available,0);
   IF a IN ('adjust','import') THEN
    IF coalesce(old_version,0) IS DISTINCT FROM (item->>'version')::int OR (x->>'mode'='opening' AND old_version IS NOT NULL) THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
    IF x->>'mode' IN ('opening','count') THEN
     SELECT coalesce(-sum(delta),0) INTO held FROM stock_movement WHERE org_id=tenant AND variant_id=v AND rack_id=r AND kind IN ('reserve','release');
     IF available+held+delta_qty IS DISTINCT FROM (item->>'pieces')::int THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
    END IF;
    IF role_name<>'owner' AND ((delta_qty>0 AND NOT rights ? 'add') OR (delta_qty<0 AND NOT rights ? 'remove')
     OR (a='import' AND NOT rights ? 'count')) THEN RAISE insufficient_privilege; END IF;
    event:=CASE WHEN x->>'mode'='opening' THEN 'opening' WHEN x->>'mode' IN ('count','correction') THEN 'correction' ELSE 'adjust' END;
   ELSIF a='purchase' THEN
    source_line:=(item->>'line')::uuid;
    value_paise:=(item->>'quantity')::bigint*(item->>'cost')::bigint;
    IF delta_qty<>(item->>'quantity')::bigint*(item->>'pack')::bigint OR delta_qty<=0 THEN RAISE EXCEPTION 'INVALID_CONVERSION'; END IF;
    billed:=billed+value_paise;
    UPDATE variant SET cost_paise=value_paise/delta_qty,version=version+1,updated_at=now(),updated_by=actor WHERE org_id=tenant AND id=v;
    INSERT INTO purchase_line(id,org_id,created_by,purchase_id,variant_id,position,sr,pieces,original_units,line_paise,rate_paise,stickers)
    SELECT source_line,tenant,actor,op,v,idx,idx::text,delta_qty,item,value_paise,coalesce((pricing->>'rate')::bigint,rate_paise),0 FROM variant WHERE org_id=tenant AND id=v;
    event:='purchase';
   ELSIF a='move' THEN event:='move';
   ELSE
    IF delta_qty>=0 THEN RAISE EXCEPTION 'INVALID_RETURN'; END IF;
    IF a<>'openReturn' THEN
     SELECT l.pieces+coalesce(sum(m.delta),0) INTO remaining FROM purchase_line l LEFT JOIN stock_movement m
      ON m.org_id=l.org_id AND m.receipt_line=l.id WHERE l.org_id=tenant AND l.id=(item->>'receipt')::uuid
      AND l.purchase_id=(x->>'purchase')::uuid GROUP BY l.id;
     IF remaining IS NULL OR remaining+delta_qty<0 THEN RAISE EXCEPTION 'INVALID_RETURN'; END IF;
    END IF;
    event:='supplier_return';
   END IF;
   IF available+delta_qty<0 THEN RAISE EXCEPTION 'STOCK_SHORT'; END IF;
   IF delta_qty=0 THEN CONTINUE; END IF;
   INSERT INTO stock(id,org_id,created_by,variant_id,rack_id,pieces)
    VALUES((item->>'stockId')::uuid,tenant,actor,v,r,available+delta_qty)
    ON CONFLICT(org_id,variant_id,rack_id) DO UPDATE SET pieces=excluded.pieces,version=stock.version+1,updated_at=now(),updated_by=actor;
   INSERT INTO stock_movement(id,org_id,created_by,variant_id,rack_id,sku,delta,kind,operation_id,line_id,receipt_line)
    VALUES((item->>'movement')::uuid,tenant,actor,v,r,code,delta_qty,event,op,source_line,(item->>'receipt')::uuid);
  END LOOP;
  IF idx=0 OR (a='purchase' AND billed<>(x->>'goods')::bigint) THEN RAISE EXCEPTION 'INVALID_TOTAL'; END IF;
 END IF;
END $$;
REVOKE ALL ON FUNCTION post_catalogue(uuid,uuid,text,jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION post_catalogue(uuid,uuid,text,jsonb,jsonb) TO mba_app;
