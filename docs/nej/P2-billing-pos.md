# P2 — Billing POS (port of Blythe Diva)

**Depends on:** P1 (stock core). **Reference repo:** `riya782007/Yogendra` at `493afea` (11 Dec 2026), read-only. **Read first:** `docs/ceo/03-documents-and-printing.md`, `docs/ceo/06-design.md`, and in the reference: `app/actions/billing_*.ts`, `orders.ts`, `saveOrderBill.ts`, `payments.ts`, `orderCharges.ts`, `openReturns.ts`, `components/admin/POSClient.tsx`, `EstimateClient.tsx`, `EstimateEditor.tsx`, `EditBillPanel.tsx`, `app/(admin)/admin/invoice/[id]`, `estimate/[id]`, `returns/[id]`, `orders/*`, `backorders`, `lib/orderBill.ts`, `lib/customerLedger.ts`, and migrations `0055`, `0059`, `0064`, `0066`, `0071`, `0073`.

## Goal

Blythe Diva's billing (1,765 bills, ~₹1.38 crore since July, 60 pieces a bill) for any shop that unlocks `billing`, with every rule the owner asked for over months, plus the scan behaviours shops need from P1 stickers.

## 1. What to port (all of it)

- **POS counter** (`POSClient`): scan/search, lines, retail/wholesale rates, line + bill discount, salesperson, customer pick/add, payment (cash, UPI, bank — real account named via payment methods), print.
- **Documents:** cash bill, GST invoice (inclusive/exclusive, CGST/SGST vs IGST by state code, buyer GSTIN/address/state, HSN summary, `0059` preserve wholesale GST on edit), estimate, return; **conversions**: estimate → order/bill, cash ↔ GST.
- **Estimates:** create/edit, **hold = stock reservation** (`hold_estimate`, `release_estimate_hold`, `resync_estimate_hold`): reserve committed pieces, no revenue; billing releases the hold and charges only what was taken ("committed 50, took 20, 30 comes back"); deny/resume release.
- **Orders:** wholesale and online orders, COD/held orders reserve stock (`reserve_held_order_stock`, `release_held_order_stock`, `confirm_cod_order`), editing a held order resyncs the reservation by trigger (`resync_held_order_stock`, `trg_order_items_resync_hold`), backorders (sell now, deliver later), packing page, dispatch, order charges (packing, courier, adjustment, TCS, discount).
- **Bill edits** (`EditBillPanel`, `edit_order_line`, `add_order_line`) with stock kept in sync; cancel (`cancel_order` puts back exactly what is still out, net of returns).
- **Returns:** sales returns and open returns (`record_sales_return`), credit to khata or refund.
- **Payments and khata:** receive payment, FIFO allocation (`lib/customerLedger.ts`), settle balance with account picker, payment methods with UPI QR.
- **Printing:** invoice page (A4), estimate print, thermal options; reprint.
- **Invariant (non-negotiable):** stock never negative; every movement records exactly what moved; the movement log's running balance always equals real stock (`0064`, `0066`). Port the integrity views too.

## 2. Add from P1 stickers

Scanning a P1 sticker adds the sticker's exact pieces at its printed rate; box/packet QR adds the packet; old `~` stickers resolve through `packages/scan`.

## 3. Multi-tenant changes

- Every function takes `org_id` from the session (never from the client) and checks `assertFeature(billing)` + permission.
- Shop-specific text (owner Hindi notes, `KR52`, Blythe Diva names, bank details) becomes settings.
- Invoice numbering per shop per series per year; GST fields from shop settings.
- Website order parts (storefront checkout) stay behind `website_*` locks; the order/billing core is shared.

## 4. Tests

**Warning:** the reference has only 22 test files (`orderBill`, `orderPayment`, `shopCatalog`, `stock-kind` cover billing); most of its rules live in SQL migrations and months of owner fixes. So **first write characterisation tests** against the reference's behaviour (read each migration's header comment: every one records an owner complaint and the fixed rule), then port, then make the same tests pass here. Port `tests/orderBill.test.ts`, `orderPayment.test.ts`, `stock-kind.test.ts`, `shopCatalog.test.ts`. Add SQL tests (pgTAP or Vitest against Supabase local) for each function in §1 covering: oversell, partial take after hold, cancel after partial return, edit held order (add/remove/swap), repeated webhook/confirm idempotency, concurrent sales of the last piece. Add RLS leak tests.

## Acceptance

- SQL invariant test over 1,000 random operations: for every product, sum(movements) = stock ≥ 0.
- e2e: estimate (50 pcs) → hold → bill 20 → 30 back in stock; COD order → reserve → edit (remove a line) → confirm → stock and history correct; GST invoice IGST for another state; return → khata credit.
- Design review per `docs/ceo/06-design.md` §5.

## Out of scope

E-invoice/e-way bill submission; website checkout UI (P4).
