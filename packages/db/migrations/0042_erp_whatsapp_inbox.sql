-- WhatsApp inbox: customers' replies to a shop's WhatsApp number, and the
-- shop's answers, in one place in the ERP. Meta sends every shop's events
-- to Newvora's one webhook and names the shop's number by its phone number
-- ID, so erp_whatsapp_route maps that ID to the shop. The route table has no
-- grants: the API reads and writes it only through the two functions below,
-- and a shop can only point a number at itself.
CREATE TABLE erp_whatsapp_route (
  phone_number_id text PRIMARY KEY CHECK(phone_number_id ~ '^[0-9]{8,20}$'),
  org_id uuid NOT NULL REFERENCES organization(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE erp_whatsapp_route ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON erp_whatsapp_route FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON erp_whatsapp_route FROM mba_app;
--> statement-breakpoint
-- Called when a shop saves WhatsApp keys: the number now belongs to the
-- current shop, and the shop's older numbers stop routing to it.
CREATE FUNCTION erp_whatsapp_route_set(phone text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE tenant uuid:=nullif(current_setting('app.org_id',true),'')::uuid;
BEGIN
 IF tenant IS NULL THEN RAISE insufficient_privilege; END IF;
 DELETE FROM erp_whatsapp_route WHERE org_id=tenant AND phone_number_id<>phone;
 INSERT INTO erp_whatsapp_route(phone_number_id,org_id) VALUES(phone,tenant)
  ON CONFLICT(phone_number_id) DO UPDATE SET org_id=tenant,updated_at=now();
END $$;
--> statement-breakpoint
CREATE FUNCTION erp_whatsapp_route_clear()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE tenant uuid:=nullif(current_setting('app.org_id',true),'')::uuid;
BEGIN
 IF tenant IS NULL THEN RAISE insufficient_privilege; END IF;
 DELETE FROM erp_whatsapp_route WHERE org_id=tenant;
END $$;
--> statement-breakpoint
-- Only the webhook, which has checked Meta's signature, asks which shop a
-- number belongs to.
CREATE FUNCTION erp_whatsapp_route_org(phone text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT org_id FROM erp_whatsapp_route WHERE phone_number_id=phone
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION erp_whatsapp_route_set(text), erp_whatsapp_route_clear(), erp_whatsapp_route_org(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION erp_whatsapp_route_set(text), erp_whatsapp_route_clear(), erp_whatsapp_route_org(text) TO mba_app;
--> statement-breakpoint
-- One chat per customer number. last_inbound_at opens Meta's 24-hour window
-- in which the shop may answer in its own words.
CREATE TABLE erp_chat (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  wa_id text NOT NULL CHECK(wa_id ~ '^[0-9]{6,20}$'),
  name text CHECK(name IS NULL OR char_length(name) <= 80),
  last_at timestamptz NOT NULL DEFAULT now(),
  last_inbound_at timestamptz,
  unread int NOT NULL DEFAULT 0 CHECK(unread >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(org_id,id),
  UNIQUE(org_id,wa_id)
);
--> statement-breakpoint
CREATE INDEX erp_chat_recent ON erp_chat(org_id,last_at DESC);
--> statement-breakpoint
CREATE TABLE erp_chat_message (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  chat_id uuid NOT NULL,
  FOREIGN KEY(org_id,chat_id) REFERENCES erp_chat(org_id,id) ON DELETE CASCADE,
  direction text NOT NULL CHECK(direction IN ('in','out')),
  kind text NOT NULL CHECK(kind IN ('text','image','document','audio','video','sticker','location','button','other')),
  body text CHECK(body IS NULL OR char_length(body) <= 4096),
  provider_id text NOT NULL CHECK(char_length(provider_id) BETWEEN 1 AND 200),
  status text NOT NULL CHECK(status IN ('received','sent','delivered','read','failed')),
  sent_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  UNIQUE(org_id,provider_id)
);
--> statement-breakpoint
CREATE INDEX erp_chat_message_chat ON erp_chat_message(org_id,chat_id,sent_at);
--> statement-breakpoint
ALTER TABLE erp_chat ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_chat FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_chat USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
ALTER TABLE erp_chat_message ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_chat_message FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_chat_message USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_chat, erp_chat_message FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_chat, erp_chat_message TO mba_app;
--> statement-breakpoint
GRANT UPDATE(name,last_at,last_inbound_at,unread) ON erp_chat TO mba_app;
--> statement-breakpoint
GRANT UPDATE(status) ON erp_chat_message TO mba_app;
