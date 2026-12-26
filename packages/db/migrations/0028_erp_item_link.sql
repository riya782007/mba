-- One item list: an ERP item may stand for one catalogue variant (the item
-- the shop's billing and labels use), and a variant for at most one ERP item,
-- so a label scanned at either counter means the same thing. The link column
-- came with 0010 and was unused until now.
CREATE UNIQUE INDEX erp_item_variant ON erp_item(org_id,variant_id) WHERE variant_id IS NOT NULL;
