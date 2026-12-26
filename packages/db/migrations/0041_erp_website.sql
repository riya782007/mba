-- Step C: ERP items on the shop website and the shared catalogue.
--
-- The website, shared catalogue pages and billing counter sell from catalogue
-- variants and catalogue stock. A shop that keeps its items and stock in the
-- ERP had nothing to show online. Two functions bridge the books:
--
-- 1. erp_website_publish(op, items): owner or admin. Creates a catalogue
--    product per ERP style and a variant per ERP item (same SKU, size, colour
--    and prices), lists it on the website and links erp_item.variant_id. A
--    catalogue variant that already carries the item's SKU is linked instead
--    of copied. Website sales then post back into ERP through the link
--    (erp-channels), as for shops that started from the catalogue.
--
-- 2. erp_website_sync(op): any member. The ERP is the stock book for linked
--    items: catalogue stock on the rack "ERP" is set to ERP on hand in whole
--    pieces (all sites, less unbilled shortages) minus pieces already held on other
--    catalogue racks, so a piece is never counted twice. Prices of variants
--    the ERP created follow the ERP's RSP, MRP and WSP. Only differences are
--    written, each as a 'correction' movement under one catalogue operation,
--    so the catalogue ledger shows every change.
CREATE FUNCTION erp_website_publish(op uuid, items uuid[])
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 tenant uuid:=nullif(current_setting('app.org_id',true),'')::uuid;
 actor uuid:=nullif(current_setting('app.user_id',true),'')::uuid;
 role_name text; vendor uuid; r record; pid uuid; vid uuid; n int:=0;
BEGIN
 SELECT m.role INTO role_name FROM org_member m JOIN organization o ON o.id=m.org_id
  WHERE m.org_id=tenant AND m.user_id=actor AND o.deleted_at IS NULL;
 IF role_name IS NULL OR role_name NOT IN ('owner','admin') THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(tenant::text,1));
 INSERT INTO supplier(id,org_id,created_by,name,identity_key,defaults)
  VALUES(op,tenant,actor,'ERP items','erp','{}')
  ON CONFLICT(org_id,identity_key) DO UPDATE SET updated_at=now() RETURNING id INTO vendor;
 FOR r IN
  SELECT i.id,i.sku,i.size,i.colour,i.mrp,i.rsp,i.wsp,s.code,s.name,s.hsn,
   coalesce(s.category,'') category,coalesce(s.department,'') department
  FROM erp_item i JOIN erp_style s ON s.org_id=i.org_id AND s.id=i.style_id
  WHERE i.org_id=tenant AND i.active AND s.active AND i.variant_id IS NULL AND i.rsp>0
   AND (items IS NULL OR i.id=ANY(items))
  ORDER BY s.code,i.sku LIMIT 500
 LOOP
  SELECT v.id INTO vid FROM variant v WHERE v.org_id=tenant AND upper(v.sku)=r.sku
   AND NOT EXISTS(SELECT FROM erp_item x WHERE x.org_id=tenant AND x.variant_id=v.id);
  IF vid IS NULL THEN
   SELECT id INTO pid FROM product WHERE org_id=tenant AND supplier_id=vendor AND identity_key='erp:'||r.code;
   IF pid IS NULL THEN
    pid:=gen_random_uuid();
    INSERT INTO product(id,org_id,created_by,supplier_id,article,identity_key,name,unit,details)
    VALUES(pid,tenant,actor,vendor,r.code,'erp:'||r.code,r.name,'piece',
     jsonb_build_object('category',r.category,'subcategory',r.department,'style',r.code,'hsn',r.hsn));
    INSERT INTO website_listing(id,org_id,created_by,product_id,retail,trade)
    VALUES(gen_random_uuid(),tenant,actor,pid,true,true) ON CONFLICT(org_id,product_id) DO NOTHING;
   END IF;
   IF EXISTS(SELECT FROM variant WHERE org_id=tenant AND sku=r.sku) THEN CONTINUE; END IF;
   vid:=gen_random_uuid();
   INSERT INTO variant(id,org_id,created_by,product_id,sku,colour,size,polish,aliases,pack,cost_paise,rate_paise,pricing)
   VALUES(vid,tenant,actor,pid,r.sku,
    CASE WHEN upper(r.size) IN ('FREE','NA','-') THEN r.colour ELSE r.colour||' / '||r.size END,
    CASE WHEN upper(r.size) IN ('FREE','NA','-') THEN '' ELSE r.size END,'','[]',1,0,r.rsp,
    jsonb_build_object('rate',r.rsp,'mrp',r.mrp,'wholesale',r.wsp));
  END IF;
  UPDATE erp_item SET variant_id=vid,version=version+1,updated_at=now(),updated_by=actor
   WHERE org_id=tenant AND id=r.id;
  n:=n+1;
 END LOOP;
 RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION erp_website_publish(uuid,uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION erp_website_publish(uuid,uuid[]) TO mba_app;
--> statement-breakpoint
CREATE FUNCTION erp_website_sync(op uuid)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 tenant uuid:=nullif(current_setting('app.org_id',true),'')::uuid;
 actor uuid:=nullif(current_setting('app.user_id',true),'')::uuid;
 erp_rack uuid; r record; n int:=0; logged boolean:=false;
BEGIN
 IF NOT EXISTS(SELECT FROM org_member m JOIN organization o ON o.id=m.org_id
  WHERE m.org_id=tenant AND m.user_id=actor AND o.deleted_at IS NULL) THEN RAISE insufficient_privilege; END IF;
 IF NOT EXISTS(SELECT FROM erp_item WHERE org_id=tenant AND variant_id IS NOT NULL) THEN RETURN 0; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(tenant::text,1));
 -- Prices of the variants the ERP created follow the ERP.
 UPDATE variant v SET rate_paise=i.rsp,
   pricing=jsonb_build_object('rate',i.rsp,'mrp',i.mrp,'wholesale',i.wsp),
   version=v.version+1,updated_at=now(),updated_by=actor
  FROM erp_item i, product p, supplier s
  WHERE i.org_id=tenant AND v.org_id=tenant AND v.id=i.variant_id AND p.org_id=tenant AND p.id=v.product_id
   AND s.org_id=tenant AND s.id=p.supplier_id AND s.identity_key='erp' AND i.rsp>0
   AND (v.rate_paise<>i.rsp OR v.pricing IS DISTINCT FROM jsonb_build_object('rate',i.rsp,'mrp',i.mrp,'wholesale',i.wsp));
 INSERT INTO rack(id,org_id,created_by,code) VALUES(gen_random_uuid(),tenant,actor,'ERP')
  ON CONFLICT(org_id,code) DO NOTHING;
 SELECT id INTO erp_rack FROM rack WHERE org_id=tenant AND code='ERP';
 FOR r IN
  WITH erp AS (
   SELECT i.variant_id v,
    -- ERP quantities are in thousandths; the website sells whole pieces.
    greatest(floor((coalesce((SELECT sum(l.qty_left) FROM erp_stock_layer l WHERE l.org_id=tenant AND l.item_id=i.id),0)
     -coalesce((SELECT sum(d.qty_left) FROM erp_stock_deficit d WHERE d.org_id=tenant AND d.item_id=i.id),0))/1000),0) want
   FROM erp_item i WHERE i.org_id=tenant AND i.variant_id IS NOT NULL),
  other AS (
   SELECT p.variant_id v,sum(p.pieces+p.held) pieces FROM catalogue_positions p
   WHERE p.org_id=tenant AND p.rack_id<>erp_rack GROUP BY p.variant_id),
  here AS (
   SELECT p.variant_id v,p.pieces,p.held FROM catalogue_positions p
   WHERE p.org_id=tenant AND p.rack_id=erp_rack)
  SELECT e.v,var.sku,coalesce(h.pieces,0)::bigint have,
   greatest(e.want-coalesce(o.pieces,0)-coalesce(h.held,0),0)::bigint target
  FROM erp e JOIN variant var ON var.org_id=tenant AND var.id=e.v
  LEFT JOIN other o ON o.v=e.v LEFT JOIN here h ON h.v=e.v
  WHERE greatest(e.want-coalesce(o.pieces,0)-coalesce(h.held,0),0)<>coalesce(h.pieces,0)
 LOOP
  IF NOT logged THEN
   INSERT INTO catalogue_operation(id,org_id,created_by,operation_id,request_hash,action,payload,result)
   VALUES(op,tenant,actor,op,'erp-sync','erpSync','{"reason":"ERP stock"}','{}');
   logged:=true;
  END IF;
  INSERT INTO stock(id,org_id,created_by,variant_id,rack_id,pieces)
   VALUES(gen_random_uuid(),tenant,actor,r.v,erp_rack,r.target)
   ON CONFLICT(org_id,variant_id,rack_id) DO UPDATE SET pieces=excluded.pieces,version=stock.version+1,updated_at=now(),updated_by=actor;
  INSERT INTO stock_movement(id,org_id,created_by,variant_id,rack_id,sku,delta,kind,operation_id)
   VALUES(gen_random_uuid(),tenant,actor,r.v,erp_rack,r.sku,r.target-r.have,'correction',op);
  n:=n+1;
 END LOOP;
 RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION erp_website_sync(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION erp_website_sync(uuid) TO mba_app;
