-- E-invoice addresses. The government e-invoice schema (IRP, version 1.1)
-- needs the seller's and the buyer's address line, town and PIN code, which
-- the legal entity and customer masters did not hold. All three are optional
-- here: a B2C or cash customer never needs them, and the e-invoice export
-- lists what is missing instead of refusing to save the master.
ALTER TABLE erp_org_unit
  ADD COLUMN city text CHECK(city IS NULL OR char_length(city) BETWEEN 3 AND 50),
  ADD COLUMN pin text CHECK(pin IS NULL OR pin ~ '^[1-9][0-9]{5}$');
--> statement-breakpoint
ALTER TABLE erp_customer
  ADD COLUMN address text CHECK(address IS NULL OR char_length(address) BETWEEN 1 AND 100),
  ADD COLUMN city text CHECK(city IS NULL OR char_length(city) BETWEEN 3 AND 50),
  ADD COLUMN pin text CHECK(pin IS NULL OR pin ~ '^[1-9][0-9]{5}$');
--> statement-breakpoint
GRANT UPDATE(city,pin) ON erp_org_unit TO mba_app;
--> statement-breakpoint
GRANT UPDATE(address,city,pin) ON erp_customer TO mba_app;
