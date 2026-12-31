-- Recover short racks incrementally. Preserve the existing function identities,
-- grants, row policies, locks and accounting checks from 0007 and 0045.
-- No data rewrite. An existing negative balance may improve without reaching zero.
CREATE OR REPLACE FUNCTION stock_floor() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.pieces<0 AND (TG_OP='INSERT' OR NEW.pieces<OLD.pieces)
    AND coalesce(current_setting('app.counter_sale',true),'')<>'on' THEN
   RAISE EXCEPTION 'STOCK_SHORT';
 END IF;
 -- Owner approval applies to every receipt path, including stock imports
 -- and purchase-with-labels. An audited reversal is not a new receipt.
 IF TG_OP='UPDATE' AND OLD.pieces<0 AND NEW.pieces>OLD.pieces
    AND coalesce(current_setting('app.counter_sale',true),'')<>'restore'
    AND NOT EXISTS (SELECT FROM org_member WHERE org_id=NEW.org_id AND role='owner'
      AND user_id=nullif(current_setting('app.user_id',true),'')::uuid) THEN
   RAISE EXCEPTION 'OWNER_SETTLES';
 END IF;
 RETURN NEW;
END $$;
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
  PERFORM set_config('app.counter_sale',CASE WHEN r.difference>0 THEN 'restore' WHEN counter THEN 'on' ELSE '' END,true);
  UPDATE stock SET pieces=pieces+r.difference,version=version+1,updated_at=now(),updated_by=actor
    WHERE org_id=NEW.org_id AND variant_id=r.variant_id AND rack_id=r.rack_id
      AND (r.difference>0 OR pieces+r.difference>=0 OR (counter AND r.difference<0));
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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION post_catalogue(op uuid, k uuid, digest text, x jsonb, answer jsonb)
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
   IF available+delta_qty<0 AND delta_qty<0 THEN RAISE EXCEPTION 'STOCK_SHORT'; END IF;
   IF delta_qty=0 THEN CONTINUE; END IF;
   -- A negative proposed INSERT is rejected before ON CONFLICT can update.
   -- The existing position is already locked. Update it directly, preserving
   -- the stock trigger and the same movement record for both legs.
   IF available<0 THEN
    UPDATE stock SET pieces=pieces+delta_qty,version=version+1,updated_at=now(),updated_by=actor
      WHERE org_id=tenant AND variant_id=v AND rack_id=r;
   ELSE
   INSERT INTO stock(id,org_id,created_by,variant_id,rack_id,pieces)
    VALUES((item->>'stockId')::uuid,tenant,actor,v,r,available+delta_qty)
    ON CONFLICT(org_id,variant_id,rack_id) DO UPDATE SET pieces=excluded.pieces,version=stock.version+1,updated_at=now(),updated_by=actor;
   END IF;
   INSERT INTO stock_movement(id,org_id,created_by,variant_id,rack_id,sku,delta,kind,operation_id,line_id,receipt_line)
    VALUES((item->>'movement')::uuid,tenant,actor,v,r,code,delta_qty,event,op,source_line,(item->>'receipt')::uuid);
  END LOOP;
  IF idx=0 OR (a='purchase' AND billed<>(x->>'goods')::bigint) THEN RAISE EXCEPTION 'INVALID_TOTAL'; END IF;
 END IF;
END $$;
