-- Salespeople: the floor staff who help a shopper, many without a login.
-- Each has a short code and a name and can be switched off, never deleted,
-- so old bills keep their name. A bill line may name its salesperson; a
-- return line carries the salesperson of the line it returns, so a return
-- comes off the same person's sales. Runs after 0029 (breach register).
CREATE TABLE erp_salesperson (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  code text NOT NULL CHECK(code ~ '^[A-Z0-9]{1,12}$'),
  name text NOT NULL CHECK(char_length(name) BETWEEN 2 AND 80),
  active boolean NOT NULL DEFAULT true,
  UNIQUE(org_id,code)
);
--> statement-breakpoint
ALTER TABLE erp_bill_line ADD COLUMN salesperson_id uuid;
--> statement-breakpoint
ALTER TABLE erp_bill_line ADD CONSTRAINT erp_bill_line_salesperson FOREIGN KEY(org_id,salesperson_id) REFERENCES erp_salesperson(org_id,id);
--> statement-breakpoint
CREATE INDEX erp_bill_line_salesperson_idx ON erp_bill_line(org_id,salesperson_id) WHERE salesperson_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE erp_salesperson ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_salesperson FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_salesperson USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_salesperson FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_salesperson TO mba_app;
--> statement-breakpoint
GRANT UPDATE(name,active) ON erp_salesperson TO mba_app;
