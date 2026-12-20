-- Shopper consent and erasure for India's DPDP rules. Consent is an
-- insert-only log per mobile number and purpose (marketing offers), taken at
-- the counter or in the office; the latest row is the shopper's choice. An
-- erasure removes the mobile number and name from store bills (amounts and
-- GST stay, as the law requires the invoices), closes any points left, and
-- replaces the number in points and consent history with a random reference
-- so the history still adds up but no longer points to a person.
-- Runs after 0023 (loyalty points).
CREATE TABLE erp_shopper_consent (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  phone text NOT NULL CHECK(phone ~ '^[6-9][0-9]{9}$' OR phone ~ '^x[0-9a-f]{32}$'),
  purpose text NOT NULL CHECK(purpose IN ('marketing')),
  granted boolean NOT NULL,
  source text NOT NULL CHECK(source IN ('counter','office')),
  site_id uuid,
  bill_id uuid,
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,bill_id) REFERENCES erp_bill(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_shopper_consent_phone ON erp_shopper_consent(org_id,phone,created_at);
--> statement-breakpoint
CREATE TABLE erp_shopper_erasure (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  ref text NOT NULL CHECK(ref ~ '^x[0-9a-f]{32}$'),
  reason text NOT NULL CHECK(char_length(reason) BETWEEN 2 AND 200),
  bills int NOT NULL CHECK(bills>=0),
  points int NOT NULL CHECK(points>=0),
  value bigint NOT NULL CHECK(value>=0)
);
--> statement-breakpoint
ALTER TABLE erp_shopper_consent ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_shopper_consent FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_shopper_consent USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
ALTER TABLE erp_shopper_erasure ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_shopper_erasure FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_shopper_erasure USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_shopper_consent, erp_shopper_erasure FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_shopper_consent, erp_shopper_erasure TO mba_app;
--> statement-breakpoint
GRANT UPDATE(phone) ON erp_shopper_consent TO mba_app;
--> statement-breakpoint
ALTER TABLE erp_loyalty_lot DROP CONSTRAINT erp_loyalty_lot_phone_check;
--> statement-breakpoint
ALTER TABLE erp_loyalty_lot ADD CONSTRAINT erp_loyalty_lot_phone_check CHECK(phone ~ '^[6-9][0-9]{9}$' OR phone ~ '^x[0-9a-f]{32}$');
--> statement-breakpoint
GRANT UPDATE(phone) ON erp_loyalty_lot, erp_loyalty_entry TO mba_app;
--> statement-breakpoint
GRANT UPDATE(customer_phone,customer_name) ON erp_bill TO mba_app;
