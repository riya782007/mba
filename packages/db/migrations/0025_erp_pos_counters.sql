-- Offline counters. Each billing counter in a store has its own bill number
-- series, so a counter can number bills with no internet and two counters
-- never clash: prefix/FY/sequence, 16 characters at most (GST Rule 46(b)),
-- for example MUM1C1/26/000001. A counter is tied to one device at a time.
-- Bills made offline keep the counter, its sequence, the device time and the
-- payable the shopper was given; anything the office should look at when the
-- bill reaches the server (a price that has since changed, stock sold below
-- zero, a closed day) is kept in sync_flags.
-- Runs after 0024 (shopper consent).
CREATE TABLE erp_pos_counter (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id),
  ou_id uuid NOT NULL,
  site_id uuid NOT NULL,
  code text NOT NULL CHECK(code ~ '^[A-Z0-9]{1,3}$'),
  prefix text NOT NULL CHECK(prefix ~ '^[A-Z0-9]{2,7}$'),
  device_id uuid,
  claimed_at timestamptz,
  claimed_by uuid REFERENCES app_user(id),
  active boolean NOT NULL DEFAULT true,
  UNIQUE(org_id,site_id,code),
  UNIQUE(org_id,ou_id,prefix),
  FOREIGN KEY(org_id,site_id) REFERENCES erp_site(org_id,id),
  FOREIGN KEY(org_id,ou_id) REFERENCES erp_org_unit(org_id,id)
);
--> statement-breakpoint
ALTER TABLE erp_pos_counter ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_pos_counter FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_pos_counter USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_pos_counter FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_pos_counter TO mba_app;
--> statement-breakpoint
GRANT UPDATE(device_id,claimed_at,claimed_by,active) ON erp_pos_counter TO mba_app;
--> statement-breakpoint
ALTER TABLE erp_bill
 ADD COLUMN counter_id uuid,
 ADD COLUMN counter_seq int CHECK(counter_seq>0),
 ADD COLUMN offline_at timestamptz,
 ADD COLUMN printed_payable bigint,
 ADD COLUMN sync_flags text[] NOT NULL DEFAULT '{}',
 ADD CONSTRAINT erp_bill_counter_fk FOREIGN KEY(org_id,counter_id) REFERENCES erp_pos_counter(org_id,id),
 ADD CONSTRAINT erp_bill_counter_pair CHECK((counter_id IS NULL)=(counter_seq IS NULL));
--> statement-breakpoint
CREATE INDEX erp_bill_counter ON erp_bill(org_id,counter_id,counter_seq) WHERE counter_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX erp_bill_flagged ON erp_bill(org_id,site_id,bill_date) WHERE cardinality(sync_flags)>0;
