-- One-time setup fee (docs: Newvora plan guides). The owner picks the work on
-- the Plans page; Newvora prices it item by item (₹10,000–₹40,000) and the
-- owner pays through a Razorpay payment link. Newvora keeps these records, like
-- subscriptions; each row names the shop it is for.
CREATE TABLE setup_order (
 shop_id uuid NOT NULL REFERENCES organization(id),
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='object'),
 lines jsonb NOT NULL CHECK(jsonb_typeof(lines)='array'),
 amount bigint NOT NULL CHECK(amount BETWEEN 1000000 AND 5000000),
 currency text NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
 status text NOT NULL DEFAULT 'creating' CHECK(status IN ('creating','created','paid','cancelled')),
 provider_id text, checkout_url text,
 id uuid PRIMARY KEY, org_id uuid NOT NULL REFERENCES organization(id),
 created_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES app_user(id),
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid REFERENCES app_user(id),
 version integer NOT NULL DEFAULT 1 CHECK(version>0), UNIQUE(org_id,id), UNIQUE(org_id,provider_id));
--> statement-breakpoint
ALTER TABLE setup_order ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE setup_order FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON setup_order USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON setup_order FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON setup_order TO mba_app;
--> statement-breakpoint
GRANT UPDATE(status,provider_id,checkout_url,updated_at,updated_by,version) ON setup_order TO mba_app;
--> statement-breakpoint
CREATE INDEX setup_order_shop ON setup_order(org_id,shop_id,created_at DESC);
--> statement-breakpoint
-- A paid payment link may belong to a setup order instead of a subscription.
ALTER TABLE razorpay_event ADD COLUMN setup_order_id uuid;
--> statement-breakpoint
ALTER TABLE razorpay_event ADD FOREIGN KEY(org_id,setup_order_id) REFERENCES setup_order(org_id,id);
