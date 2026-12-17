-- ERP E3 retail management: promotions with test mode and store allocation,
-- POS day open/close (till-to-bank), bills with sale, return and exchange lines,
-- tenders, petty cash, and negative-stock deficits settled at the next receipt.
-- Bills and their lines are insert-only; a return is a new bill against a reference.
CREATE TABLE erp_promotion (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9-]{0,15}$'),
  name text NOT NULL CHECK(char_length(name) BETWEEN 2 AND 80),
  basis text NOT NULL CHECK(basis IN ('mrp','net')),
  buy_styles uuid[] NOT NULL CHECK(cardinality(buy_styles) BETWEEN 1 AND 500),
  get_styles uuid[] CHECK(get_styles IS NULL OR cardinality(get_styles) BETWEEN 1 AND 500),
  slabs jsonb NOT NULL CHECK(jsonb_typeof(slabs)='array' AND jsonb_array_length(slabs) BETWEEN 1 AND 10),
  sites uuid[] NOT NULL CHECK(cardinality(sites) BETWEEN 1 AND 500),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  priority int NOT NULL DEFAULT 100 CHECK(priority BETWEEN 1 AND 999),
  status text NOT NULL DEFAULT 'test' CHECK(status IN ('test','active','stopped')),
  CHECK(ends_on>=starts_on),
  UNIQUE(org_id,code)
);
--> statement-breakpoint
CREATE TABLE erp_pos_day (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  site_id uuid NOT NULL,
  business_date date NOT NULL,
  opening_float bigint NOT NULL CHECK(opening_float>=0),
  status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
  closed_at timestamptz,
  closed_by uuid REFERENCES app_user(id),
  cash_expected bigint,
  counted bigint CHECK(counted IS NULL OR counted>=0),
  deposited bigint CHECK(deposited IS NULL OR deposited>=0),
  float_retained bigint CHECK(float_retained IS NULL OR float_retained>=0),
  variance bigint,
  note text CHECK(note IS NULL OR char_length(note)<=200),
  CHECK((status='closed')=(closed_at IS NOT NULL AND counted IS NOT NULL AND variance IS NOT NULL)),
  CHECK(status='open' OR counted=deposited+float_retained),
  UNIQUE(org_id,site_id,business_date),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id)
);
--> statement-breakpoint
-- One open day per store at a time.
CREATE UNIQUE INDEX erp_pos_day_one_open ON erp_pos_day(org_id,site_id) WHERE status='open';
--> statement-breakpoint
CREATE TABLE erp_bill (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  site_id uuid NOT NULL,
  day_id uuid,
  doc_no text NOT NULL CHECK(char_length(doc_no) BETWEEN 1 AND 16),
  bill_date date NOT NULL,
  client_ref text NOT NULL CHECK(char_length(client_ref) BETWEEN 8 AND 64),
  customer_phone text CHECK(customer_phone IS NULL OR customer_phone ~ '^[6-9][0-9]{9}$'),
  customer_name text CHECK(customer_name IS NULL OR char_length(customer_name)<=80),
  ref_bill_id uuid,
  reason text CHECK(reason IS NULL OR char_length(reason)<=120),
  gross bigint NOT NULL,
  promo_discount bigint NOT NULL CHECK(promo_discount>=0),
  manual_bp int NOT NULL DEFAULT 0 CHECK(manual_bp BETWEEN 0 AND 10000),
  manual_discount bigint NOT NULL CHECK(manual_discount>=0),
  net bigint NOT NULL,
  taxable bigint NOT NULL,
  cgst bigint NOT NULL,
  sgst bigint NOT NULL,
  igst bigint NOT NULL,
  round_off bigint NOT NULL CHECK(abs(round_off)<=50),
  payable bigint NOT NULL,
  cost bigint NOT NULL,
  CHECK(taxable+cgst+sgst+igst=net),
  CHECK(net+round_off=payable),
  UNIQUE(org_id,client_ref),
  UNIQUE(org_id,ou_id,doc_no),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id),
  FOREIGN KEY(org_id,day_id) REFERENCES erp_pos_day(org_id,id),
  FOREIGN KEY(org_id,ref_bill_id) REFERENCES erp_bill(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_bill_day ON erp_bill(org_id,site_id,bill_date);
--> statement-breakpoint
CREATE INDEX erp_bill_phone ON erp_bill(org_id,customer_phone) WHERE customer_phone IS NOT NULL;
--> statement-breakpoint
CREATE TABLE erp_bill_line (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  UNIQUE(org_id,id),
  bill_id uuid NOT NULL,
  line_no int NOT NULL CHECK(line_no>0),
  item_id uuid NOT NULL,
  qty bigint NOT NULL CHECK(qty<>0),
  mrp bigint NOT NULL CHECK(mrp>=0),
  price bigint NOT NULL CHECK(price>=0),
  promotion_id uuid,
  promo_discount bigint NOT NULL DEFAULT 0,
  manual_discount bigint NOT NULL DEFAULT 0,
  net bigint NOT NULL,
  taxable bigint NOT NULL,
  rate int NOT NULL CHECK(rate BETWEEN 0 AND 4000),
  cgst bigint NOT NULL,
  sgst bigint NOT NULL,
  igst bigint NOT NULL,
  cost bigint NOT NULL,
  ref_line_id uuid,
  CHECK(taxable+cgst+sgst+igst=net),
  CHECK(sign(net)=sign(qty) OR net=0),
  CHECK(qty>0 OR ref_line_id IS NOT NULL),
  UNIQUE(org_id,bill_id,line_no),
  FOREIGN KEY(org_id,bill_id) REFERENCES erp_bill(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id),
  FOREIGN KEY(org_id,promotion_id) REFERENCES erp_promotion(org_id,id),
  FOREIGN KEY(org_id,ref_line_id) REFERENCES erp_bill_line(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_bill_line_ref ON erp_bill_line(org_id,ref_line_id) WHERE ref_line_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE erp_bill_tender (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  bill_id uuid NOT NULL,
  mode text NOT NULL CHECK(mode IN ('cash','card','upi','gift_voucher','wallet','credit')),
  amount bigint NOT NULL CHECK(amount<>0),
  reference text CHECK(reference IS NULL OR char_length(reference)<=40),
  FOREIGN KEY(org_id,bill_id) REFERENCES erp_bill(org_id,id)
);
--> statement-breakpoint
CREATE TABLE erp_petty_cash (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  day_id uuid NOT NULL,
  site_id uuid NOT NULL,
  on_date date NOT NULL,
  head text NOT NULL CHECK(char_length(head) BETWEEN 1 AND 40),
  amount bigint NOT NULL CHECK(amount>0),
  narration text CHECK(narration IS NULL OR char_length(narration)<=120),
  FOREIGN KEY(org_id,day_id) REFERENCES erp_pos_day(org_id,id),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id)
);
--> statement-breakpoint
-- Quantity sold without stock (store policy allows negative stock). Costed when
-- stock next arrives at that store: the receipt fills the deficit first.
CREATE TABLE erp_stock_deficit (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  site_id uuid NOT NULL,
  item_id uuid NOT NULL,
  bill_id uuid NOT NULL,
  on_date date NOT NULL,
  seq bigint NOT NULL DEFAULT nextval('erp_layer_seq'),
  qty bigint NOT NULL CHECK(qty>0),
  qty_left bigint NOT NULL CHECK(qty_left>=0 AND qty_left<=qty),
  cost_settled bigint NOT NULL DEFAULT 0 CHECK(cost_settled>=0),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,item_id) REFERENCES erp_item(org_id,id),
  FOREIGN KEY(org_id,bill_id) REFERENCES erp_bill(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_stock_deficit_open ON erp_stock_deficit(org_id,site_id,item_id,seq) WHERE qty_left>0;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['erp_promotion','erp_pos_day','erp_bill','erp_bill_line','erp_bill_tender','erp_petty_cash','erp_stock_deficit'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format($p$CREATE POLICY tenant_scope ON %I USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)$p$,t);
 EXECUTE format('REVOKE ALL ON %I FROM mba_app',t);
 EXECUTE format('GRANT SELECT,INSERT ON %I TO mba_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
GRANT UPDATE(name,slabs,sites,starts_on,ends_on,priority,status,version,updated_at,updated_by) ON erp_promotion TO mba_app;
--> statement-breakpoint
GRANT UPDATE(status,closed_at,closed_by,cash_expected,counted,deposited,float_retained,variance,note) ON erp_pos_day TO mba_app;
--> statement-breakpoint
GRANT UPDATE(qty_left,cost_settled) ON erp_stock_deficit TO mba_app;
--> statement-breakpoint
ALTER TABLE erp_stock_layer DROP CONSTRAINT erp_stock_layer_source_type_check;
--> statement-breakpoint
ALTER TABLE erp_stock_layer ADD CONSTRAINT erp_stock_layer_source_type_check CHECK(source_type IN ('grc','transfer_in','opening','production','sale_return'));
--> statement-breakpoint
ALTER TABLE erp_journal DROP CONSTRAINT erp_journal_source_type_check;
--> statement-breakpoint
ALTER TABLE erp_journal ADD CONSTRAINT erp_journal_source_type_check CHECK(source_type IN ('grc','transfer_out','transfer_in','purchase_invoice','payment','manual','reversal','pos_bill','petty_cash','day_end','deficit'));
