# P3 — Catalogue, inventory and stock movement (port of Blythe Diva)

**Depends on:** P2. **Reference:** `riya782007/Yogendra` at `493afea`: `app/actions/catalog.ts`, `products.ts`, `updateProduct.ts`, `variants.ts`, `stock.ts`, `purchases.ts`, `components/admin/ProductManager.tsx`, `ProductEditor.tsx`, `AddInventoryClient.tsx`, `AddVariantForm.tsx`, `StockAdjust.tsx`, `BulkStockImport.tsx`, `StockLedgerDrawer.tsx`, `ProductHistoryLedger.tsx`, `StockMovementsTable.tsx`, `PurchaseClient.tsx`, `PurchaseReturnClient.tsx`, `OpenPurchaseReturnClient.tsx`, pages `catalogue`, `catalogue/[sku]`, `inventory`, `stock-movements`, `purchase/[id]`, migrations with `bd_add_stock`, `bd_deduct_stock`, `move_stock`, `record_purchase`, `delete_purchase`, `record_purchase_return`, `map_purchase_line`, `bd_ledger_running_balance`.

## Goal

Blythe Diva's catalogue (5,605 designs, 13,772 variants) and stock control for any shop that unlocks `catalogue_stock`, connected to P1 (purchases create stock, labels print from designs) and P2 (sales move stock).

## Scope

- Designs and variants: photos, categories/subcategories, styles, colours, rates (retail, wholesale, MRP, overrides), visibility, out-of-stock hiding (`product_hide_oos`), bulk edits, history ledger per design.
- Inventory page: classified stock, low stock, search by name/SKU/alias.
- **Stock movements** page and per-design ledger drawer with running balance; kinds: sale, purchase, opening, adjust, reserve, release, return, move, correction — same names and meaning as Blythe Diva.
- Manual adjust (with reason, permission, audit), set exact count, bulk import (CSV/Excel), opening stock.
- Purchases (manual, non-AI) and purchase returns (cannot return more than on hand), delete purchase (reverses only units still on hand).
- "Print labels" from any design/variant → P1 print queue (if `ai_labels` unlocked; otherwise a simple barcode label template).
- Product photo handling: private storage, thumbnails; AI photo features listed in `WORK-SPLIT.md` §4 come later behind the same lock.

## Rules

Same invariants as P2 (stock ≥ 0; movement log = stock). Every write through a Postgres function. Bulk import is all-or-nothing per file with a dry-run preview.

## Tests

Port reference tests for catalogue/stock/purchases; SQL tests for each function above; import dry-run tests; RLS leak tests.

## Acceptance

- Ledger running balance equals stock for every design after a seeded month of purchases, sales, holds, returns, adjustments and moves.
- 10,000 designs: list/search p95 < 300 ms server time.
- Unlocking `catalogue_stock` on a labels-only shop shows its P1-created products and stock unchanged.
