# C05 — Catalogue: designs, variants, units, codes

**Depends on:** C04.

## Goal

A fast catalogue of designs (often thousands, with photos) that billing scans and labels print from. Mixed units with automatic piece counts.

## Scope

1. **Design** (`product`): name, category → subcategory, photos (Supabase Storage, private bucket + signed URLs, thumbnails), collection/style, supplier, cost, wholesale rate, retail rate (from price rule, overridable with `prices.edit`), MRP (optional), unit + pieces per unit, HSN/GST (default from settings), status active/hidden.
2. **Variant**: colour/size; own SKU, own stock, optional own price. "Add all colours" in one form (Rungnna AddInventory).
3. **SKU**: offline-safe generator (`<shop prefix><device letters><base36 time><counter>`, port `parse.ts newCode()` idea) or shop's own codes; unique per shop across products and variants. **Aliases**: old codes/barcodes keep scanning (`sku_alias`).
4. **Stock** in pieces, by company later (C13). Stock moves table (in/out/adjust/transfer) with reason and source document; set-exact-stock with permission `stock.adjust` and audit.
5. **Add stock** quick grid (photo-first quick add; CSV/Excel import with template download).
6. Search: by name, SKU, alias, category; typeahead < 150 ms on 10k designs (index + trigram).
7. Cost visible only with `cost.view`; with `rates.coded` the cost shows as the price code.

## Acceptance

- Units: selling 3 DOZEN of a design records 36 pieces; PAIR doubles; tests for each unit.
- Alias: scanning an old code finds the design.
- 10,000 seeded designs: list/search p95 < 300 ms server time.
- RLS + permission tests (cost hidden from Salesperson in API responses, not just UI).

## Out of scope

Purchases (C08), labels (C07), website listing fields (C14).
