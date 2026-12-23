-- Personal data breaches (DPDP Rules, rule 7). One row per breach: when the
-- company found out (the Board's full report is due 72 hours later), what
-- happened, which data, how many shoppers, the likely effect, what was done
-- and what shoppers can do. Each step keeps when it was done and by whom:
-- the Board told, the shoppers told (and how many), the full report sent
-- with its cause and the fix. A breach is closed with an outcome, never
-- deleted. Runs after 0028 (one item list).
CREATE TABLE erp_privacy_breach (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1,
  aware_at timestamptz NOT NULL,
  summary text NOT NULL CHECK(char_length(summary) BETWEEN 10 AND 1000),
  data_kinds text NOT NULL CHECK(char_length(data_kinds) BETWEEN 3 AND 300),
  affected int CHECK(affected IS NULL OR affected>=0),
  impact text NOT NULL CHECK(char_length(impact) BETWEEN 5 AND 600),
  mitigation text NOT NULL CHECK(char_length(mitigation) BETWEEN 5 AND 600),
  shopper_steps text NOT NULL CHECK(char_length(shopper_steps) BETWEEN 5 AND 600),
  board_told_at timestamptz,
  board_told_by uuid REFERENCES app_user(id),
  shoppers_told_at timestamptz,
  shoppers_told_by uuid REFERENCES app_user(id),
  shoppers_told int CHECK(shoppers_told IS NULL OR shoppers_told>=0),
  cause text CHECK(cause IS NULL OR char_length(cause) BETWEEN 5 AND 1000),
  remedial text CHECK(remedial IS NULL OR char_length(remedial) BETWEEN 5 AND 1000),
  board_report_at timestamptz,
  board_report_by uuid REFERENCES app_user(id),
  closed_at timestamptz,
  closed_by uuid REFERENCES app_user(id),
  outcome text CHECK(outcome IS NULL OR char_length(outcome) BETWEEN 2 AND 500),
  CHECK((closed_at IS NULL)=(outcome IS NULL)),
  CHECK((shoppers_told_at IS NULL)=(shoppers_told IS NULL)),
  CHECK(board_report_at IS NULL OR (cause IS NOT NULL AND remedial IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX erp_privacy_breach_open ON erp_privacy_breach(org_id,aware_at) WHERE closed_at IS NULL;
--> statement-breakpoint
ALTER TABLE erp_privacy_breach ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_privacy_breach FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_privacy_breach USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_privacy_breach FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_privacy_breach TO mba_app;
--> statement-breakpoint
GRANT UPDATE(version,affected,impact,mitigation,shopper_steps,board_told_at,board_told_by,shoppers_told_at,shoppers_told_by,shoppers_told,cause,remedial,board_report_at,board_report_by,closed_at,closed_by,outcome) ON erp_privacy_breach TO mba_app;
