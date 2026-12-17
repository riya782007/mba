-- ERP E1: vendors, purchase orders, goods receipts, stock transfers,
-- FIFO cost layers and the signed stock movement ledger.
-- Invariant: for every site and item, the sum of movements equals what is
-- left in that site's layers (checked by erp_stock_mismatches()).
CREATE SEQUENCE erp_layer_seq;
--> statement-breakpoint
CREATE TABLE erp_vendor (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9-]{0,11}$'),
  name text NOT NULL CHECK(char_length(name) BETWEEN 2 AND 100),
  gstin text CHECK(gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  state_code text NOT NULL CHECK(state_code ~ '^(0[1-9]|[12][0-9]|3[0-8]|97|99)$'),
  payment_days int NOT NULL DEFAULT 30 CHECK(payment_days BETWEEN 0 AND 365),
  active boolean NOT NULL DEFAULT true,
  CHECK(gstin IS NULL OR left(gstin,2)=state_code),
  UNIQUE(org_id,code)
);
--> statement-breakpoint
CREATE UNIQUE INDEX erp_vendor_gstin ON erp_vendor(org_id,gstin) WHERE gstin IS NOT NULL;
--> statement-breakpoint
CREATE TABLE erp_po (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  site_id uuid NOT NULL,
  vendor_id uuid NOT NULL,
  doc_no text NOT NULL,
  doc_date date NOT NULL,
  fiscal_year text GENERATED ALWAYS AS (erp_fiscal_year(doc_date)) STORED,
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','closed','cancelled')),
  approved_by uuid REFERENCES app_user(id),
  approved_at timestamptz,
  CHECK((status IN ('approved','closed'))=(approved_by IS NOT NULL)),
  UNIQUE(org_id,ou_id,fiscal_year,doc_no),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,vendor_id) REFERENCES erp_vendor(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_po_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  UNIQUE(org_id,id),
  po_id uuid NOT NULL,
  line_no int NOT NULL CHECK(line_no>0),
  item_id uuid NOT NULL,
  qty bigint NOT NULL CHECK(qty>0),
  rate bigint NOT NULL CHECK(rate>=0),
  tax_bp int CHECK(tax_bp BETWEEN 0 AND 10000),
  received bigint NOT NULL DEFAULT 0 CHECK(received>=0 AND received<=qty),
  UNIQUE(po_id,line_no),
  FOREIGN KEY(org_id,po_id) REFERENCES erp_po(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_grc (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  site_id uuid NOT NULL,
  vendor_id uuid NOT NULL,
  po_id uuid,
  doc_no text NOT NULL,
  doc_date date NOT NULL,
  fiscal_year text GENERATED ALWAYS AS (erp_fiscal_year(doc_date)) STORED,
  vendor_ref text CHECK(vendor_ref IS NULL OR char_length(vendor_ref)<=40),
  value bigint NOT NULL CHECK(value>=0),
  UNIQUE(org_id,ou_id,fiscal_year,doc_no),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,vendor_id) REFERENCES erp_vendor(org_id,id),
  FOREIGN KEY(org_id,po_id) REFERENCES erp_po(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_grc_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  UNIQUE(org_id,id),
  grc_id uuid NOT NULL,
  line_no int NOT NULL CHECK(line_no>0),
  item_id uuid NOT NULL,
  po_line_id uuid,
  qty bigint NOT NULL CHECK(qty>0),
  rate bigint NOT NULL CHECK(rate>=0),
  value bigint NOT NULL CHECK(value>=0),
  UNIQUE(grc_id,line_no),
  FOREIGN KEY(org_id,grc_id) REFERENCES erp_grc(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id),
  FOREIGN KEY(org_id,po_line_id) REFERENCES erp_po_line(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_transfer (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  from_site uuid NOT NULL,
  to_site uuid NOT NULL,
  doc_no text NOT NULL,
  doc_date date NOT NULL,
  fiscal_year text GENERATED ALWAYS AS (erp_fiscal_year(doc_date)) STORED,
  status text NOT NULL DEFAULT 'in_transit' CHECK(status IN ('in_transit','received')),
  value bigint NOT NULL CHECK(value>=0),
  received_no text,
  received_on date,
  CHECK(from_site<>to_site),
  CHECK((status='received')=(received_on IS NOT NULL AND received_no IS NOT NULL)),
  CHECK(received_on IS NULL OR received_on>=doc_date),
  UNIQUE(org_id,ou_id,fiscal_year,doc_no),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,from_site) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,to_site) REFERENCES erp_site(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_transfer_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  UNIQUE(org_id,id),
  transfer_id uuid NOT NULL,
  line_no int NOT NULL CHECK(line_no>0),
  item_id uuid NOT NULL,
  qty_sent bigint NOT NULL CHECK(qty_sent>0),
  value_sent bigint NOT NULL CHECK(value_sent>=0),
  -- FIFO slices consumed at the sending site: [{layer,qty,cost}], used to value the receipt.
  slices jsonb NOT NULL CHECK(jsonb_typeof(slices)='array'),
  qty_received bigint CHECK(qty_received IS NULL OR qty_received BETWEEN 0 AND qty_sent),
  shortage_value bigint CHECK(shortage_value IS NULL OR shortage_value>=0),
  shortage_reason text CHECK(shortage_reason IS NULL OR char_length(shortage_reason) BETWEEN 2 AND 200),
  CHECK(qty_received IS NULL OR qty_received=qty_sent OR shortage_reason IS NOT NULL),
  UNIQUE(transfer_id,line_no),
  FOREIGN KEY(org_id,transfer_id) REFERENCES erp_transfer(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_stock_layer (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(org_id,id),
  site_id uuid NOT NULL,
  item_id uuid NOT NULL,
  received_on date NOT NULL,
  seq bigint NOT NULL DEFAULT nextval('erp_layer_seq'),
  source_type text NOT NULL CHECK(source_type IN ('grc','transfer_in','opening','production')),
  source_id uuid NOT NULL,
  qty_in bigint NOT NULL CHECK(qty_in>0),
  qty_left bigint NOT NULL CHECK(qty_left>=0 AND qty_left<=qty_in),
  value_in bigint NOT NULL CHECK(value_in>=0),
  value_left bigint NOT NULL CHECK(value_left>=0 AND value_left<=value_in),
  CHECK(qty_left>0 OR value_left=0),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_stock_layer_open ON erp_stock_layer(org_id,site_id,item_id,received_on,seq) WHERE qty_left>0;
--> statement-breakpoint
CREATE TABLE erp_stock_move (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  site_id uuid NOT NULL,
  item_id uuid NOT NULL,
  layer_id uuid NOT NULL,
  on_date date NOT NULL,
  doc_type text NOT NULL CHECK(doc_type IN ('grc','transfer_out','transfer_in','sale','sale_return','purchase_return','adjustment','opening','production')),
  doc_id uuid NOT NULL,
  qty bigint NOT NULL CHECK(qty<>0),
  value bigint NOT NULL,
  CHECK(sign(qty)=sign(value) OR value=0),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id),
  FOREIGN KEY(org_id,layer_id) REFERENCES erp_stock_layer(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_stock_move_item ON erp_stock_move(org_id,item_id,site_id,on_date);
--> statement-breakpoint
-- Transactional outbox: written with the document, drained by the worker
-- (finance postings, notifications). Never lost, never sent twice per id.
CREATE TABLE erp_outbox (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  event text NOT NULL CHECK(event ~ '^[a-z_]+\.[a-z_]+$'),
  doc_id uuid NOT NULL,
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
  processed_at timestamptz
);
--> statement-breakpoint
CREATE INDEX erp_outbox_pending ON erp_outbox(created_at) WHERE processed_at IS NULL;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['erp_vendor','erp_po','erp_po_line','erp_grc','erp_grc_line','erp_transfer','erp_transfer_line','erp_stock_layer','erp_stock_move','erp_outbox'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
 EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
 EXECUTE format('GRANT SELECT,INSERT ON %I TO mba_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE erp_layer_seq TO mba_app;
--> statement-breakpoint
GRANT UPDATE(name,payment_days,active,version,updated_at,updated_by) ON erp_vendor TO mba_app;
--> statement-breakpoint
GRANT UPDATE(status,approved_by,approved_at,version,updated_at,updated_by) ON erp_po TO mba_app;
--> statement-breakpoint
GRANT UPDATE(received) ON erp_po_line TO mba_app;
--> statement-breakpoint
GRANT UPDATE(status,received_no,received_on,version,updated_at,updated_by) ON erp_transfer TO mba_app;
--> statement-breakpoint
GRANT UPDATE(qty_received,shortage_value,shortage_reason) ON erp_transfer_line TO mba_app;
--> statement-breakpoint
GRANT UPDATE(qty_left,value_left) ON erp_stock_layer TO mba_app;
--> statement-breakpoint
-- Rows where the movement ledger disagrees with the layers. Must always be empty.
CREATE FUNCTION erp_stock_mismatches()
RETURNS TABLE(site_id uuid, item_id uuid, moved_qty bigint, layer_qty bigint, moved_value bigint, layer_value bigint)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 WITH m AS (SELECT site_id,item_id,sum(qty)::bigint q,sum(value)::bigint v FROM erp_stock_move GROUP BY 1,2),
 l AS (SELECT site_id,item_id,sum(qty_left)::bigint q,sum(value_left)::bigint v FROM erp_stock_layer GROUP BY 1,2)
 SELECT coalesce(m.site_id,l.site_id),coalesce(m.item_id,l.item_id),coalesce(m.q,0),coalesce(l.q,0),coalesce(m.v,0),coalesce(l.v,0)
 FROM m FULL JOIN l ON m.site_id=l.site_id AND m.item_id=l.item_id
 WHERE coalesce(m.q,0)<>coalesce(l.q,0) OR coalesce(m.v,0)<>coalesce(l.v,0)
$$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION erp_stock_mismatches() TO mba_app;
