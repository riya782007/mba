CREATE TABLE label_settings (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  config jsonb NOT NULL,
  UNIQUE(org_id)
);
CREATE TABLE rack (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  code text NOT NULL,
  UNIQUE(org_id,code)
);
CREATE TABLE counter_printer (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  counter text NOT NULL,
  profile jsonb NOT NULL,
  verified text,
  UNIQUE(org_id,counter)
);
CREATE TABLE supplier (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  name text NOT NULL,
  identity_key text NOT NULL,
  defaults jsonb NOT NULL,
  UNIQUE(org_id,identity_key)
);
CREATE TABLE purchase_photo (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  object_key text NOT NULL,
  expires_at timestamptz NOT NULL,
  keep boolean NOT NULL,
  ready boolean NOT NULL,
  UNIQUE(org_id,object_key)
);
CREATE TABLE purchase_draft (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  payload jsonb NOT NULL,
  closed boolean NOT NULL
);
CREATE TABLE ai_call (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  currency text NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
  provider text NOT NULL,
  model text NOT NULL,
  tokens bigint,
  cost_paise bigint,
  ms int,
  status text NOT NULL
);
CREATE TABLE product (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  supplier_id uuid NOT NULL,
  article text NOT NULL,
  identity_key text NOT NULL,
  name text NOT NULL,
  unit text NOT NULL,
  UNIQUE(org_id,supplier_id,identity_key),
  FOREIGN KEY(org_id,supplier_id) REFERENCES supplier(org_id,id)
);
CREATE TABLE variant (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  currency text NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
  product_id uuid NOT NULL,
  sku text NOT NULL,
  colour text NOT NULL,
  pack int NOT NULL,
  cost_paise bigint NOT NULL,
  rate_paise bigint NOT NULL,
  UNIQUE(org_id,product_id,colour),
  UNIQUE(org_id,sku),
  CHECK(pack>0 AND cost_paise>=0 AND rate_paise>0),
  FOREIGN KEY(org_id,product_id) REFERENCES product(org_id,id)
);
CREATE TABLE purchase_series (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  counter text NOT NULL,
  next_no bigint NOT NULL,
  UNIQUE(org_id,counter)
);
CREATE TABLE purchase (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  currency text NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
  supplier_id uuid NOT NULL,
  bill text NOT NULL,
  bill_key text NOT NULL,
  bill_date date NOT NULL,
  counter text NOT NULL,
  serial bigint NOT NULL,
  goods_paise bigint NOT NULL,
  tax_paise bigint NOT NULL,
  freight_paise bigint NOT NULL,
  payable_paise bigint NOT NULL,
  photo_id uuid,
  UNIQUE(org_id,supplier_id,bill_key),
  UNIQUE(org_id,counter,serial),
  CHECK(length(trim(bill_key))>0 AND goods_paise>0 AND tax_paise>=0 AND freight_paise>=0 AND payable_paise=goods_paise+tax_paise+freight_paise),
  FOREIGN KEY(org_id,supplier_id) REFERENCES supplier(org_id,id),
  FOREIGN KEY(org_id,photo_id) REFERENCES purchase_photo(org_id,id)
);
CREATE TABLE purchase_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  currency text NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
  purchase_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  position int NOT NULL,
  sr text NOT NULL,
  pieces int NOT NULL,
  original_units jsonb NOT NULL,
  line_paise bigint NOT NULL,
  rate_paise bigint NOT NULL,
  stickers int NOT NULL,
  UNIQUE(org_id,purchase_id,position),
  CHECK(pieces>0 AND line_paise>0 AND rate_paise>0 AND stickers BETWEEN 0 AND 5000),
  FOREIGN KEY(org_id,purchase_id) REFERENCES purchase(org_id,id),
  FOREIGN KEY(org_id,variant_id) REFERENCES variant(org_id,id)
);
CREATE TABLE stock (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  variant_id uuid NOT NULL,
  rack_id uuid NOT NULL,
  pieces bigint NOT NULL,
  UNIQUE(org_id,variant_id,rack_id),
  CHECK(pieces>=0),
  FOREIGN KEY(org_id,variant_id) REFERENCES variant(org_id,id),
  FOREIGN KEY(org_id,rack_id) REFERENCES rack(org_id,id)
);
CREATE TABLE stock_movement (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  variant_id uuid NOT NULL,
  rack_id uuid NOT NULL,
  line_id uuid NOT NULL,
  sku text NOT NULL,
  delta int NOT NULL,
  UNIQUE(org_id,line_id),
  CHECK(delta>0),
  FOREIGN KEY(org_id,variant_id) REFERENCES variant(org_id,id),
  FOREIGN KEY(org_id,rack_id) REFERENCES rack(org_id,id),
  FOREIGN KEY(org_id,line_id) REFERENCES purchase_line(org_id,id)
);
CREATE TABLE print_job (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  purchase_id uuid,
  counter text NOT NULL,
  snapshot jsonb NOT NULL,
  total int NOT NULL,
  state text NOT NULL,
  confirmed int NOT NULL,
  sent int NOT NULL,
  CHECK(state in ('ready','sending','done','stopped') AND total BETWEEN 1 AND 5000 AND confirmed BETWEEN 0 AND total AND sent BETWEEN confirmed AND total),
  FOREIGN KEY(org_id,purchase_id) REFERENCES purchase(org_id,id)
);
CREATE TABLE purchase_outbox (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  purchase_id uuid NOT NULL,
  kind text NOT NULL,
  UNIQUE(org_id,purchase_id,kind),
  FOREIGN KEY(org_id,purchase_id) REFERENCES purchase(org_id,id)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['label_settings', 'rack', 'counter_printer', 'supplier', 'purchase_photo', 'purchase_draft', 'ai_call', 'product', 'variant', 'purchase_series', 'purchase', 'purchase_line', 'stock', 'stock_movement', 'print_job', 'purchase_outbox'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
 EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
 EXECUTE format('GRANT SELECT ON %I TO mba_app',t);
 END LOOP;
END $$;
GRANT INSERT ON label_settings,rack,counter_printer,purchase_photo,purchase_draft,ai_call,print_job TO mba_app;
GRANT UPDATE(config,version,updated_at,updated_by) ON label_settings TO mba_app;
GRANT UPDATE(profile,verified,version,updated_at,updated_by) ON counter_printer TO mba_app;
GRANT UPDATE(keep,ready,version,updated_at,updated_by) ON purchase_photo TO mba_app;
GRANT UPDATE(payload,version,updated_at,updated_by) ON purchase_draft TO mba_app;
GRANT UPDATE(tokens,cost_paise,ms,status) ON ai_call TO mba_app;
GRANT UPDATE(state,confirmed,sent,version,updated_at,updated_by) ON print_job TO mba_app;
GRANT SELECT,UPDATE(ready) ON purchase_photo TO mba_system;
CREATE INDEX photo_due ON purchase_photo(expires_at) WHERE NOT keep;
CREATE INDEX ai_period ON ai_call(org_id,created_at);
CREATE INDEX jobs_order ON print_job(org_id,counter,created_at);

-- Only the scoped definer can write inventory, suppliers, numbering and movements.
-- All purchase writers take the shop lock before reading configuration or variants.
CREATE FUNCTION record_purchase_with_labels(org uuid, payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 actor uuid:=nullif(current_setting('app.user_id',true),'')::uuid;
 member_role text; grants jsonb; revision int; supplier_uuid uuid; rack_uuid uuid;
 purchase_uuid uuid:=(payload->>'id')::uuid; product_uuid uuid; variant_uuid uuid;
 counter_name text:=payload->>'counter'; seq bigint; item jsonb; label jsonb;
 code text; idx int:=0; qty int; pack_size int; count_labels int; batch int:=0;
 total bigint:=0; units bigint:=0; snapshot jsonb:='[]'; cost bigint; sale bigint;
 article_key text; seen jsonb:='{}'; signature jsonb; variant_key text; pack_defaults jsonb:='{}';
BEGIN
 IF org IS NULL OR org IS DISTINCT FROM nullif(current_setting('app.org_id',true),'')::uuid OR actor IS NULL THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(org::text,1));
 SELECT m.role INTO member_role FROM org_member m JOIN organization o ON m.org_id=o.id
 WHERE o.id=org AND o.deleted_at IS NULL AND m.user_id=actor;
 SELECT version,config->'grants'->member_role INTO revision,grants FROM label_settings WHERE org_id=org;
 IF member_role IS NULL OR (member_role<>'owner' AND NOT coalesce(grants @> '["purchases.ai_save","cost.view"]',false))
 OR NOT EXISTS(SELECT FROM shop_entitlement WHERE org_id=org AND feature='ai_labels' AND starts_at<=now() AND ends_at>now() AND revoked_at IS NULL)
 THEN RAISE insufficient_privilege; END IF;
 IF coalesce(revision,0) IS DISTINCT FROM (payload->>'version')::int THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
 SELECT id INTO rack_uuid FROM rack WHERE org_id=org AND rack.code=payload->>'rack';
 IF rack_uuid IS NULL THEN RAISE EXCEPTION 'INVALID_RACK'; END IF;
 IF payload->>'photo' IS NOT NULL AND NOT EXISTS(SELECT FROM purchase_photo WHERE org_id=org AND id=(payload->>'photo')::uuid AND ready AND (keep OR expires_at>now())) THEN RAISE EXCEPTION 'INVALID_PHOTO'; END IF;
 IF payload->>'draft' IS NOT NULL THEN
 UPDATE purchase_draft SET closed=true,version=version+1,updated_at=now(),updated_by=actor
 WHERE id=(payload->>'draft')::uuid AND org_id=org AND created_by=actor AND NOT closed AND version=(payload->>'draftVersion')::int;
 IF NOT FOUND THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
 END IF;
 IF jsonb_array_length(payload->'lines') NOT BETWEEN 1 AND 250 OR (payload->>'stickers')::int>5000 THEN RAISE EXCEPTION 'BATCH_TOO_LARGE'; END IF;
 INSERT INTO supplier(id,org_id,created_by,name,identity_key,defaults)
 VALUES((payload->>'supplierId')::uuid,org,actor,payload->>'supplier',payload->>'supplierKey','{}')
 ON CONFLICT(org_id,identity_key) DO UPDATE SET updated_at=now(),updated_by=actor,version=supplier.version+1 RETURNING id INTO supplier_uuid;
 INSERT INTO purchase_series(id,org_id,created_by,counter,next_no)
 VALUES((payload->>'series')::uuid,org,actor,counter_name,2)
 ON CONFLICT(org_id,counter) DO UPDATE SET next_no=purchase_series.next_no+1,updated_at=now(),updated_by=actor,version=purchase_series.version+1
 RETURNING next_no-1 INTO seq;
 INSERT INTO purchase(id,org_id,created_by,supplier_id,bill,bill_key,bill_date,counter,serial,goods_paise,tax_paise,freight_paise,payable_paise,photo_id)
 VALUES(purchase_uuid,org,actor,supplier_uuid,payload->>'bill',payload->>'billKey',(payload->>'date')::date,counter_name,seq,
 (payload->>'goods')::bigint,(payload->>'tax')::bigint,(payload->>'freight')::bigint,(payload->>'payable')::bigint,(payload->>'photo')::uuid)
 ON CONFLICT(org_id,supplier_id,bill_key) DO NOTHING;
 IF NOT FOUND THEN RAISE EXCEPTION 'DUPLICATE_BILL'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(payload->'lines') LOOP
 idx:=idx+1;
 qty:=(item->>'pieces')::int; pack_size:=(item->>'pack')::int;
 cost:=(item->>'cost')::bigint; sale:=(item->>'rate')::bigint;
 count_labels:=(item->>'stickers')::int;
 IF cost<=0 OR pack_size<=0 OR qty<>(item->>'quantity')::bigint*(CASE WHEN item->>'unit'='piece' THEN 1 ELSE pack_size END)
 OR (item->>'goods')::bigint<>cost*(item->>'quantity')::bigint OR (item->>'unit'='dozen' AND pack_size<>12) THEN RAISE EXCEPTION 'INVALID_CONVERSION'; END IF;
 total:=total+(item->>'goods')::bigint; units:=units+qty; batch:=batch+count_labels;
 article_key:=item->>'identity';
 variant_key:=jsonb_build_array(article_key,item->>'colourKey')::text;
 signature:=jsonb_build_array(item->>'nameKey',cost,sale,pack_size,item->>'unit');
 IF seen ? variant_key AND seen->variant_key<>signature THEN RAISE EXCEPTION 'ARTICLE_CONFLICT'; END IF;
 seen:=seen||jsonb_build_object(variant_key,signature);
 pack_defaults:=pack_defaults||jsonb_build_object(item->>'nameKey',pack_size);
 INSERT INTO product(id,org_id,created_by,supplier_id,article,identity_key,name,unit)
 VALUES((item->>'productId')::uuid,org,actor,supplier_uuid,item->>'article',article_key,item->>'name',item->>'unit')
 ON CONFLICT(org_id,supplier_id,identity_key) DO UPDATE SET updated_at=now(),updated_by=actor,version=product.version+1 RETURNING id INTO product_uuid;
 INSERT INTO variant(id,org_id,created_by,product_id,sku,colour,pack,cost_paise,rate_paise)
 VALUES((item->>'variantId')::uuid,org,actor,product_uuid,item->>'sku',item->>'colourKey',pack_size,(item->>'unitCost')::bigint,sale)
 ON CONFLICT(org_id,product_id,colour) DO UPDATE SET pack=excluded.pack,cost_paise=excluded.cost_paise,rate_paise=excluded.rate_paise,updated_at=now(),updated_by=actor,version=variant.version+1
 RETURNING id,sku INTO variant_uuid,code;
 INSERT INTO purchase_line(id,org_id,created_by,purchase_id,variant_id,position,sr,pieces,original_units,line_paise,rate_paise,stickers)
 VALUES((item->>'id')::uuid,org,actor,purchase_uuid,variant_uuid,idx,item->>'sr',qty,item->'original',(item->>'goods')::bigint,sale,count_labels);
 INSERT INTO stock(id,org_id,created_by,variant_id,rack_id,pieces)
 VALUES((item->>'stockId')::uuid,org,actor,variant_uuid,rack_uuid,qty)
 ON CONFLICT(org_id,variant_id,rack_id) DO UPDATE SET pieces=stock.pieces+excluded.pieces,updated_at=now(),updated_by=actor,version=stock.version+1;
 INSERT INTO stock_movement(id,org_id,created_by,variant_id,rack_id,line_id,sku,delta)
 VALUES((item->>'movementId')::uuid,org,actor,variant_uuid,rack_uuid,(item->>'id')::uuid,code,qty);
 label:=jsonb_build_object('p',jsonb_build_object('id',variant_uuid,'code',code,'item',item->>'name','style',item->>'article',
 'color',item->>'colour','type','PCS','tk','','rate',sale,'cost_code',item->>'costCode'),'line',coalesce(nullif(item->>'sr',''),idx::text));
 IF item->'original'->>'stickers' IS NULL AND qty%pack_size>0 THEN
 IF count_labels<>qty/pack_size+1 THEN RAISE EXCEPTION 'INVALID_CONVERSION'; END IF;
 count_labels:=count_labels-1;
 IF count_labels>0 THEN snapshot:=snapshot||jsonb_build_array(label||jsonb_build_object('copies',count_labels,'qtyOnLabel',pack_size)); END IF;
 snapshot:=snapshot||jsonb_build_array(label||jsonb_build_object('copies',1,'qtyOnLabel',qty%pack_size));
 ELSIF count_labels>0 THEN snapshot:=snapshot||jsonb_build_array(label||jsonb_build_object('copies',count_labels,'qtyOnLabel',pack_size)); END IF;
 END LOOP;
 IF batch>5000 OR batch<>(payload->>'stickers')::int OR total<>(payload->>'goods')::bigint THEN RAISE EXCEPTION 'INVALID_TOTAL'; END IF;
 UPDATE supplier s SET defaults=s.defaults||pack_defaults WHERE id=supplier_uuid;
 IF batch>0 THEN
 INSERT INTO print_job(id,org_id,created_by,purchase_id,counter,snapshot,total,state,confirmed,sent)
 VALUES((payload->>'job')::uuid,org,actor,purchase_uuid,counter_name,snapshot,batch,'ready',0,0);
 END IF;
 INSERT INTO purchase_outbox(id,org_id,created_by,purchase_id,kind) VALUES((payload->>'outbox')::uuid,org,actor,purchase_uuid,'purchase.recorded');
 RETURN jsonb_build_object('id',purchase_uuid,'serial',seq,'pieces',units,'stickers',batch,'payable',(payload->>'payable')::bigint);
END $$;
REVOKE ALL ON FUNCTION record_purchase_with_labels(uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION record_purchase_with_labels(uuid,jsonb) TO mba_app;
GRANT UPDATE(cost_paise) ON usage_event TO mba_app;
ALTER TABLE purchase_photo ADD COLUMN purged_at timestamptz;
GRANT UPDATE(purged_at) ON purchase_photo TO mba_system;
