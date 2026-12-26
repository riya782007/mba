-- Payment links: a Razorpay payment link for a GST invoice, made with the
-- shop's own Razorpay keys from Connections. When a check finds the link
-- paid, the ERP posts an ordinary customer receipt into the chosen bank
-- account and remembers it here, so a link is never booked twice.
CREATE TABLE erp_payment_link (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  invoice_id uuid NOT NULL,
  account_id uuid NOT NULL,
  provider_id text NOT NULL CHECK(provider_id ~ '^plink_[A-Za-z0-9]{6,30}$'),
  url text NOT NULL CHECK(url ~ '^https://' AND char_length(url) <= 200),
  amount bigint NOT NULL CHECK(amount>0),
  status text NOT NULL DEFAULT 'created' CHECK(status IN ('created','paid','cancelled','expired')),
  receipt_id uuid,
  CHECK((status='paid')=(receipt_id IS NOT NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  UNIQUE(org_id,provider_id),
  FOREIGN KEY(org_id,invoice_id) REFERENCES erp_sales_invoice(org_id,id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX erp_payment_link_open ON erp_payment_link(org_id,invoice_id) WHERE status='created';
--> statement-breakpoint
ALTER TABLE erp_payment_link ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_payment_link FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_payment_link USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_payment_link FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_payment_link TO mba_app;
--> statement-breakpoint
GRANT UPDATE(status,receipt_id,updated_at,updated_by,version) ON erp_payment_link TO mba_app;
