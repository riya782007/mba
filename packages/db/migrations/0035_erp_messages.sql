-- WhatsApp messages: a record of each bill or GST invoice a shop sent from
-- its own WhatsApp number, with Meta's message ID or the reason it failed.
-- The customer's phone is not copied here; it stays on the bill or customer.
CREATE TABLE erp_message (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  kind text NOT NULL CHECK(kind IN ('bill','invoice')),
  doc_id uuid NOT NULL,
  channel text NOT NULL DEFAULT 'whatsapp' CHECK(channel IN ('whatsapp')),
  status text NOT NULL CHECK(status IN ('sent','failed')),
  provider_id text CHECK(provider_id IS NULL OR char_length(provider_id) BETWEEN 1 AND 200),
  problem text CHECK(problem IS NULL OR char_length(problem) BETWEEN 1 AND 60),
  CHECK((status='sent')=(provider_id IS NOT NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_message_doc ON erp_message(org_id,kind,doc_id,created_at);
--> statement-breakpoint
ALTER TABLE erp_message ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_message FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_message USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_message FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_message TO mba_app;
