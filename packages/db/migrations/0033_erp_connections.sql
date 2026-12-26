-- Connections: the outside services a shop links to the ERP with its own
-- keys (payments, shipping, WhatsApp). The keys are sealed with the same
-- AES-GCM key as website payment credentials and never leave the API; the
-- screen sees only the provider, a masked hint and the last test result.
CREATE TABLE erp_connection (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  provider text NOT NULL CHECK(provider IN ('razorpay','shiprocket','whatsapp')),
  encrypted_credentials bytea NOT NULL,
  hint text NOT NULL CHECK(char_length(hint) BETWEEN 1 AND 80),
  status text NOT NULL DEFAULT 'saved' CHECK(status IN ('saved','ok','failed')),
  problem text CHECK(problem IS NULL OR char_length(problem) <= 60),
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  UNIQUE(org_id,provider)
);
--> statement-breakpoint
ALTER TABLE erp_connection ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_connection FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_connection USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_connection FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT,DELETE ON erp_connection TO mba_app;
--> statement-breakpoint
GRANT UPDATE(encrypted_credentials,hint,status,problem,checked_at,updated_at,updated_by,version) ON erp_connection TO mba_app;
