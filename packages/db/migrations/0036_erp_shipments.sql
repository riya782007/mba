-- Shipments: a delivery challan booked with Shiprocket under the shop's own
-- account (keys from Connections). Shiprocket charges the shop's wallet for
-- the courier; the ERP keeps the order, shipment and AWB numbers, the label
-- and the last tracking status. One live shipment per challan.
CREATE TABLE erp_shipment (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  challan_id uuid NOT NULL,
  provider_order_id text NOT NULL CHECK(provider_order_id ~ '^[0-9]{1,20}$'),
  provider_shipment_id text NOT NULL CHECK(provider_shipment_id ~ '^[0-9]{1,20}$'),
  awb text CHECK(awb IS NULL OR awb ~ '^[A-Za-z0-9-]{4,40}$'),
  courier text CHECK(courier IS NULL OR char_length(courier) BETWEEN 1 AND 80),
  status text NOT NULL DEFAULT 'booked' CHECK(status IN ('booked','in_transit','delivered','returned','cancelled')),
  tracking text CHECK(tracking IS NULL OR char_length(tracking) BETWEEN 1 AND 60),
  cod boolean NOT NULL,
  weight_g int NOT NULL CHECK(weight_g BETWEEN 10 AND 100000),
  length_cm int NOT NULL CHECK(length_cm BETWEEN 1 AND 300),
  breadth_cm int NOT NULL CHECK(breadth_cm BETWEEN 1 AND 300),
  height_cm int NOT NULL CHECK(height_cm BETWEEN 1 AND 300),
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  FOREIGN KEY(org_id,challan_id) REFERENCES erp_challan(org_id,id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX erp_shipment_live ON erp_shipment(org_id,challan_id) WHERE status<>'cancelled';
--> statement-breakpoint
ALTER TABLE erp_shipment ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_shipment FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_shipment USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_shipment FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_shipment TO mba_app;
--> statement-breakpoint
GRANT UPDATE(awb,courier,status,tracking,checked_at,updated_at,updated_by,version) ON erp_shipment TO mba_app;
