-- ERP Foundation (E0): legal entities, sites, style x size x colour items,
-- GST-compliant document numbering and period locks.
-- New enum values are added here but never used in this migration: Postgres
-- forbids using an enum value in the transaction that adds it.
ALTER TYPE feature ADD VALUE IF NOT EXISTS 'erp';
--> statement-breakpoint
ALTER TYPE plan_code ADD VALUE IF NOT EXISTS 'erp';
--> statement-breakpoint
ALTER TYPE plan_code ADD VALUE IF NOT EXISTS 'erp_suite';
--> statement-breakpoint
-- Organization Unit = one legal entity / GSTIN registration.
CREATE TABLE erp_org_unit (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9-]{0,11}$'),
  legal_name text NOT NULL CHECK(char_length(legal_name) BETWEEN 2 AND 100),
  gstin text CHECK(gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  state_code text NOT NULL CHECK(state_code ~ '^(0[1-9]|[12][0-9]|3[0-8]|97|99)$'),
  address text CHECK(address IS NULL OR char_length(address)<=300),
  CHECK(gstin IS NULL OR left(gstin,2)=state_code),
  UNIQUE(org_id,code)
);
--> statement-breakpoint
CREATE UNIQUE INDEX erp_org_unit_gstin ON erp_org_unit(org_id,gstin) WHERE gstin IS NOT NULL;
--> statement-breakpoint
-- Organization Site: HO, warehouse, DC, company-owned / franchise stores,
-- shop-in-shop counters and unmanaged (secondary-sales) sites.
CREATE TABLE erp_site (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9-]{0,11}$'),
  name text NOT NULL CHECK(char_length(name) BETWEEN 2 AND 80),
  kind text NOT NULL CHECK(kind IN ('head_office','warehouse','distribution_center','store_coco','store_fofo','shop_in_shop','unmanaged')),
  state_code text NOT NULL CHECK(state_code ~ '^(0[1-9]|[12][0-9]|3[0-8]|97|99)$'),
  city text CHECK(city IS NULL OR char_length(city)<=60),
  active boolean NOT NULL DEFAULT true,
  -- POS master policy, validated by the API contract (negative stock, max manual
  -- discount, petty cash heads, modes of payment, day-end rules).
  policy jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(policy)='object'),
  UNIQUE(org_id,code),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id)
);
--> statement-breakpoint
-- A managed site bills under its legal entity's GSTIN, so it must be in the
-- same state. Unmanaged sites only report secondary sales.
CREATE FUNCTION erp_site_state_check() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE ou_state text;
BEGIN
 SELECT state_code INTO ou_state FROM erp_org_unit WHERE org_id=NEW.org_id AND id=NEW.ou_id AND gstin IS NOT NULL;
 IF NEW.kind<>'unmanaged' AND ou_state IS NOT NULL AND ou_state<>NEW.state_code THEN
  RAISE EXCEPTION 'SITE_STATE_MISMATCH' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER erp_site_state BEFORE INSERT OR UPDATE OF ou_id,state_code,kind ON erp_site
FOR EACH ROW EXECUTE FUNCTION erp_site_state_check();
--> statement-breakpoint
-- Style (article) carries HSN and grouping; items are its size x colour cells.
CREATE TABLE erp_style (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9._/-]{0,23}$'),
  name text NOT NULL CHECK(char_length(name) BETWEEN 2 AND 120),
  hsn text NOT NULL CHECK(hsn ~ '^[0-9]{4}([0-9]{2}){0,2}$'),
  uom text NOT NULL DEFAULT 'PCS' CHECK(uom IN ('PCS','PAIR','SET','MTR','KG')),
  department text CHECK(department IS NULL OR char_length(department)<=40),
  category text CHECK(category IS NULL OR char_length(category)<=40),
  brand text CHECK(brand IS NULL OR char_length(brand)<=40),
  attrs jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(attrs)='object'),
  active boolean NOT NULL DEFAULT true,
  UNIQUE(org_id,code)
);
--> statement-breakpoint
CREATE TABLE erp_item (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  style_id uuid NOT NULL,
  size text NOT NULL CHECK(char_length(size) BETWEEN 1 AND 12),
  colour text NOT NULL CHECK(char_length(colour) BETWEEN 1 AND 30),
  sku text NOT NULL CHECK(sku ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
  barcode text CHECK(barcode IS NULL OR barcode ~ '^[0-9A-Z.$/+%-]{4,32}$'),
  mrp bigint NOT NULL CHECK(mrp>=0),
  rsp bigint NOT NULL CHECK(rsp>=0),
  wsp bigint NOT NULL CHECK(wsp>=0),
  active boolean NOT NULL DEFAULT true,
  -- Optional bridge to the New Era Jewels catalogue variant for mixed shops.
  variant_id uuid,
  CHECK(wsp<=rsp AND rsp<=mrp),
  UNIQUE(org_id,style_id,size,colour),
  UNIQUE(org_id,sku),
  FOREIGN KEY(org_id,style_id) REFERENCES erp_style(org_id,id),
  FOREIGN KEY(org_id,variant_id) REFERENCES variant(org_id,id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX erp_item_barcode ON erp_item(org_id,barcode) WHERE barcode IS NOT NULL;
--> statement-breakpoint
-- Document numbering per legal entity, document type and financial year.
-- GST Rule 46: at most 16 characters of letters, digits, '-' and '/', unique per year.
CREATE TABLE erp_number_series (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  doc_type text NOT NULL CHECK(doc_type IN ('po','grc','purchase_invoice','purchase_return','debit_note','credit_note','transfer_out','transfer_in','sales_order','delivery_challan','sales_invoice','sales_return','service_invoice','pos_bill','journal','job_order')),
  fiscal_year text NOT NULL CHECK(fiscal_year ~ '^20[0-9]{2}-[0-9]{2}$'),
  prefix text NOT NULL DEFAULT '' CHECK(prefix ~ '^[A-Za-z0-9/-]{0,12}$'),
  width int NOT NULL DEFAULT 5 CHECK(width BETWEEN 1 AND 10),
  next_no bigint NOT NULL DEFAULT 1 CHECK(next_no>=1),
  CHECK(char_length(prefix)+width<=16),
  UNIQUE(org_id,ou_id,doc_type,fiscal_year),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_period_lock (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  module text NOT NULL CHECK(module IN ('inventory','finance')),
  locked_through date NOT NULL,
  UNIQUE(org_id,ou_id,module),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id)
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['erp_org_unit','erp_site','erp_style','erp_item','erp_number_series','erp_period_lock'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
 EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
 EXECUTE format('GRANT SELECT,INSERT ON %I TO mba_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
GRANT UPDATE(legal_name,address,version,updated_at,updated_by) ON erp_org_unit TO mba_app;
--> statement-breakpoint
GRANT UPDATE(name,kind,city,active,policy,version,updated_at,updated_by) ON erp_site TO mba_app;
--> statement-breakpoint
GRANT UPDATE(name,hsn,uom,department,category,brand,attrs,active,version,updated_at,updated_by) ON erp_style TO mba_app;
--> statement-breakpoint
GRANT UPDATE(barcode,mrp,rsp,wsp,active,variant_id,version,updated_at,updated_by) ON erp_item TO mba_app;
--> statement-breakpoint
GRANT UPDATE(next_no,version,updated_at,updated_by) ON erp_number_series TO mba_app;
--> statement-breakpoint
GRANT UPDATE(locked_through,version,updated_at,updated_by) ON erp_period_lock TO mba_app;
--> statement-breakpoint
-- Indian financial year (April-March) of a date, e.g. 2026-12-17 -> '2026-27'.
CREATE FUNCTION erp_fiscal_year(d date) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT (extract(year FROM d)::int - CASE WHEN extract(month FROM d)<4 THEN 1 ELSE 0 END)::text
  || '-' || lpad(((extract(year FROM d)::int - CASE WHEN extract(month FROM d)<4 THEN 1 ELSE 0 END + 1) % 100)::text,2,'0')
$$;
--> statement-breakpoint
-- Next document number. Runs inside the document's own transaction, so a
-- rolled-back document gives its number back (gap-free within a series).
CREATE FUNCTION erp_next_doc_no(ou uuid, doc text, on_date date) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE s erp_number_series; actor uuid:=nullif(current_setting('app.user_id',true),'')::uuid;
BEGIN
 UPDATE erp_number_series SET next_no=next_no+1,version=version+1,updated_at=now(),updated_by=actor
 WHERE org_id=nullif(current_setting('app.org_id',true),'')::uuid AND ou_id=ou AND doc_type=doc AND fiscal_year=erp_fiscal_year(on_date)
 RETURNING * INTO s;
 IF NOT FOUND THEN RAISE EXCEPTION 'NO_NUMBER_SERIES' USING ERRCODE='P0002'; END IF;
 IF char_length((s.next_no-1)::text)>s.width THEN RAISE EXCEPTION 'NUMBER_SERIES_EXHAUSTED' USING ERRCODE='22003'; END IF;
 RETURN s.prefix || lpad((s.next_no-1)::text,s.width,'0');
END $$;
--> statement-breakpoint
-- Every document posting calls this first.
CREATE FUNCTION erp_assert_period_open(ou uuid, mod text, on_date date) RETURNS void
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM erp_period_lock WHERE org_id=nullif(current_setting('app.org_id',true),'')::uuid
   AND ou_id=ou AND module=mod AND on_date<=locked_through) THEN
  RAISE EXCEPTION 'PERIOD_LOCKED' USING ERRCODE='P0001';
 END IF;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION erp_next_doc_no(uuid,text,date), erp_assert_period_open(uuid,text,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION erp_next_doc_no(uuid,text,date), erp_assert_period_open(uuid,text,date), erp_fiscal_year(date) TO mba_app;
