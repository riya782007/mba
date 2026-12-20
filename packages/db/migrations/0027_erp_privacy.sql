-- Shopper privacy (India's DPDP Act 2023 and Rules 2025), on top of the
-- consent log and erasure of 0024. One privacy setting per company: the
-- notice shown at the counter before a mobile number is taken (and printed on
-- the bill), who answers requests and complaints, and how many months a
-- shopper may stay away before their number is erased (none = never). A
-- register of shoppers' requests (see their data, correct it, erase it,
-- withdraw consent, complain, name a nominee), each due within 90 days.
-- Erasures now say whether a request or the retention rule caused them.
-- Runs after 0026 (card and UPI payouts).
CREATE TABLE erp_privacy (
  org_id uuid PRIMARY KEY REFERENCES organization(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  notice text NOT NULL CHECK(char_length(notice) BETWEEN 20 AND 600),
  contact text NOT NULL CHECK(char_length(contact) BETWEEN 5 AND 200),
  retention_months int CHECK(retention_months IS NULL OR retention_months BETWEEN 12 AND 120)
);
--> statement-breakpoint
CREATE TABLE erp_shopper_request (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  phone text NOT NULL CHECK(phone ~ '^[6-9][0-9]{9}$' OR phone ~ '^x[0-9a-f]{32}$'),
  kind text NOT NULL CHECK(kind IN ('access','correction','erasure','withdraw','grievance','nominate')),
  received_on date NOT NULL,
  note text CHECK(note IS NULL OR char_length(note)<=500),
  status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','done','refused')),
  closed_at timestamptz,
  closed_by uuid REFERENCES app_user(id),
  outcome text CHECK(outcome IS NULL OR char_length(outcome) BETWEEN 2 AND 500),
  CHECK((status='open')=(closed_at IS NULL)),
  CHECK(status='open' OR outcome IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX erp_shopper_request_open ON erp_shopper_request(org_id,received_on) WHERE status='open';
--> statement-breakpoint
CREATE INDEX erp_shopper_request_phone ON erp_shopper_request(org_id,phone);
--> statement-breakpoint
ALTER TABLE erp_privacy ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_privacy FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_privacy USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
ALTER TABLE erp_shopper_request ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_shopper_request FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_shopper_request USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_privacy, erp_shopper_request FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_privacy, erp_shopper_request TO mba_app;
--> statement-breakpoint
GRANT UPDATE(updated_at,updated_by,notice,contact,retention_months) ON erp_privacy TO mba_app;
--> statement-breakpoint
GRANT UPDATE(phone,status,closed_at,closed_by,outcome) ON erp_shopper_request TO mba_app;
--> statement-breakpoint
ALTER TABLE erp_shopper_erasure ADD COLUMN cause text NOT NULL DEFAULT 'request' CHECK(cause IN ('request','retention'));
