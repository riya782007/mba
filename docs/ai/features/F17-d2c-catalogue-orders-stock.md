> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F17 — D2C Blueprint: catalogue, orders, stock, contribution margin

**Depends on:** F07, F10 (extends F11 and F13). Enabled for ventures with Blueprint `d2c_brand` (stage `validation`/`live`). **Read first:** `01`, `02`, `04`, F07 accounting rules.
**Get the accounting treatment below reviewed by a CA** and list the review in the PR.

## Goal
Give a D2C founder the numbers that decide survival — contribution margin per order, RTO (return-to-origin) rate, repeat purchase rate, stock on hand and its value — from a simple catalogue, order and stock system, booked correctly in the ledger.

## Accounting treatment (MVP)
- **GST:** all GST lines below apply only when the venture's legal entity has a GSTIN (F07 eligibility rule); otherwise GST is not charged on sales and GST paid on purchases is part of inventory cost.
- **Inventory valuation:** weighted average cost (AVCO) per SKU per location.
- **Revenue recognition:** when an order is **Delivered**. Money received before delivery (prepaid orders) is a liability **Customer Advances** until delivery.
- **COD orders that come back (RTO)** never become revenue; forward + return shipping are expenses; stock returns to inventory at its average cost.
- **Returns after delivery:** reverse revenue via **Sales Returns & Refunds** (contra-income), restock if resellable (else write-off to **Inventory Write-off** expense).
- New system accounts added to the D2C template: `Customer Advances` (liability), `Goods in Transit` (asset), `Inventory Write-off` (expense), `Sales Returns & Refunds` (contra-income; shared with F11).
- Invariant (tested nightly and in tests): Inventory account balance = Σ `stock_balance.value_minor`; Goods in Transit balance = cost of shipped-not-delivered/not-RTO orders.

## In scope

### 1. Tables
```
product (id, org_id, venture_id, name, description, status CHECK IN ('active','archived'), hsn_code text NULL, gst_rate_bp int NULL,   -- basis points, e.g. 1800 = 18%
  price_includes_gst bool DEFAULT true, created_*, version)
product_variant (id, org_id, product_id, sku text, option_values jsonb, price_minor bigint, currency, barcode NULL,
  low_stock_threshold int NULL, status, UNIQUE (org_id, sku))
stock_location (id, org_id, venture_id, name, kind CHECK IN ('warehouse','store','3pl','other'), archived_at)
stock_movement (id, org_id, variant_id, location_id, kind CHECK IN ('receive','sale','rto_return','customer_return','adjustment','transfer_in','transfer_out','write_off'),
  quantity int NOT NULL CHECK (quantity <> 0),  -- + in, − out
  unit_cost_minor bigint NOT NULL, order_id NULL, reference text NULL, journal_entry_id NULL, created_by, created_at)   -- immutable
stock_balance (org_id, variant_id, location_id, on_hand int, avg_cost_minor bigint, value_minor bigint, updated_at, PRIMARY KEY (org_id, variant_id, location_id))
sales_order (id, org_id, venture_id, number text (unique per venture), channel CHECK IN ('website','marketplace','social','offline','other'),
  channel_order_ref text NULL, customer_contact_id, placed_at, payment_method CHECK IN ('prepaid','cod'),
  status CHECK IN ('placed','shipped','delivered','rto','cancelled','returned','partially_returned'),
  subtotal_minor, discount_minor, shipping_charged_minor, gst_minor, total_minor, currency,
  shipping_cost_minor bigint NULL, packaging_cost_minor bigint NULL, gateway_fee_minor bigint NULL,
  location_id, created_*, version, UNIQUE (org_id, venture_id, channel, channel_order_ref))
sales_order_line (id, org_id, order_id, variant_id, quantity int CHECK (> 0), unit_price_minor, discount_minor, gst_rate_bp, line_total_minor, unit_cost_at_delivery_minor NULL)
sales_order_event (id, org_id, order_id, from_status, to_status, at, by_user_id, journal_entry_id NULL, note)
```
- `stock_movement` immutable (trigger); `stock_balance` updated in the same transaction with `SELECT … FOR UPDATE`; negative on-hand blocked unless the org enables "allow negative stock" (default off → `INSUFFICIENT_STOCK`).
- AVCO on receive: `new_avg = (on_hand × avg + qty × unit_cost) ÷ (on_hand + qty)` using `packages/money` ratio functions (round half away from zero to the paisa).

### 2. Order state machine and postings (all via `packages/ledger`, idempotent per order event)
| Transition | Stock | Ledger |
|---|---|---|
| placed (prepaid, payment received) | reserve (no movement in MVP) | Dr Bank/Razorpay Clearing / Cr Customer Advances (total) — if payment comes via F11, see §5 |
| placed → shipped | `sale` movement out at current avg cost | Dr Goods in Transit / Cr Inventory (Σ qty × avg cost) — keeps the Inventory account equal to stock value |
| shipped → delivered (prepaid) | — | Dr Customer Advances (total) / Cr Sales — Products (net) / Cr GST Output (gst); Dr COGS / Cr Goods in Transit (same cost as at shipping); Dr Shipping & Courier, Packaging, Gateway Fees / Cr Accounts Payable or Bank (if costs entered) |
| shipped → delivered (COD) | — | Dr Accounts Receivable (COD remittance due from courier) / Cr Sales (net) / Cr GST Output; COGS from Goods in Transit as above; costs as above |
| shipped → rto | `rto_return` movement back at the same unit cost | Dr Inventory / Cr Goods in Transit; no revenue; shipping (forward + return) expensed |
| delivered → returned / partially_returned | `customer_return` (restock) or `write_off` | Dr Sales Returns & Refunds (net) + Dr GST Output (gst) / Cr Customer refund payable or Bank; restock: Dr Inventory / Cr COGS; write-off: Dr Inventory Write-off / Cr Inventory |
| placed → cancelled | release | refund of any advance: Dr Customer Advances / Cr Bank |
Illegal transitions → `INVALID_ORDER_TRANSITION`. Every posting links `journal_entry_id` on the event.

### 3. Screens (venture rail → Delivery for D2C)
Second-level menu: CATALOGUE: Products · Stock · Locations | ORDERS: Orders · Import | INSIGHTS: Unit economics.
- **Products**: list with variants, price, GST rate, stock on hand, stock value (finance users), low-stock badge; create/edit; archive.
- **Stock**: by location; **Receive stock** (supplier contact, variant lines with qty and unit cost, paid/unpaid → posts Dr Inventory [+ GST Input] / Cr Bank or AP via F07); **Adjust** (reason required; write-off posts expense); **Transfer** between locations.
- **Orders**: list with filters (status, channel, payment method, date), quick status actions, order page with timeline and the journal lines produced (finance users).
- **Import orders (CSV)**: map columns (order ref, date, customer name/phone/email, SKU, qty, price, payment method, status, shipping cost) → preview → dedupe on (channel, channel_order_ref) → import job → report. Templates for common exports may be offered only if their column formats are verified from the platform's official documentation; otherwise generic mapping only.
- **Unit economics** (finance users), period filter:
  - Orders, delivered orders, **AOV** (delivered revenue ÷ delivered orders)
  - **RTO %** = RTO orders ÷ (delivered + RTO) for COD orders; overall too
  - **Contribution margin per order (CM1)** = net revenue − COGS − shipping − packaging − gateway fees (delivered orders); **CM1 %**
  - **CM2** = CM1 − marketing spend (ledger accounts 6000/6010 for the venture in the period)
  - **Repeat purchase rate (90 days)** = customers with ≥ 2 delivered orders within 90 days of their first ÷ customers whose first delivered order was ≥ 90 days ago
  - **Blended CAC (estimate)** = marketing spend ÷ new customers (first delivered order in the period) — labelled "estimate"
  - Every metric shows its definition and drills down to orders/lines.

### 4. Advisors (extend F13 with tests)
`d2c.low_stock` (warning; variant on-hand ≤ threshold), `d2c.rto_high` (warning; COD RTO % > 25% over the last 30 days with ≥ 20 COD orders; threshold configurable), `d2c.negative_cm1` (error; CM1 < 0 over the last 30 days with ≥ 20 delivered orders).

### 5. Interaction with F11 (Razorpay)
Add a link setting `payment_treatment`: `income_on_capture` (default for non-D2C) or `customer_advance_until_delivery` (default when the venture has the D2C orders module enabled). With the latter, captured payments post Dr Razorpay Clearing / Cr Customer Advances and are matched to orders by `notes.mba_order` or channel order reference; unmatched → F11 "Needs review".

### 6. Permissions (extend matrix with tests)
`catalogue.view` (venture access), `catalogue.edit` / `inventory.adjust` / `order.manage` (owner, admin, manager; member may `order.manage` if the owner enables it), cost/margin data requires `finance.view`.

## Out of scope
Shopify/WooCommerce/marketplace API sync, courier integrations, Meta Conversions API, FIFO/batch tracking, purchase orders workflow, multi-currency.

## Acceptance criteria
1. Receiving 10 units at ₹100 then 10 at ₹120 gives AVCO ₹110.00; selling 5 posts COGS ₹550.00.
2. A COD order that goes RTO creates no revenue, returns stock at the same cost, and expenses shipping both ways.
3. A prepaid order: payment → Customer Advances; delivery → revenue + GST + COGS; P&L recognises revenue only on delivery.
4. A return after delivery reverses revenue and GST and restocks (or writes off) correctly; trial balance stays balanced.
5. CSV import of 500 orders with 20 duplicates imports 480 and reports 20 skipped.
6. Unit-economics metrics match a hand-calculated fixture (≥ 60 orders, mixed COD/prepaid/RTO/returns) to the paisa / 0.01%.
7. Negative stock blocked by default (`INSUFFICIENT_STOCK`).
8. Low stock, high RTO and negative CM1 rules fire at the right boundaries.
9. Razorpay payment with `customer_advance_until_delivery` posts to Customer Advances and matches the order.
10. After any sequence of order and stock operations, Inventory ledger balance equals total stock value and Goods in Transit equals the cost of in-transit orders.

## Tests
Unit (AVCO, state machine, postings per transition, metric formulas), property tests (stock value = Σ movements; ledger stays balanced across random order lifecycles), integration (imports, permissions, F11 interplay), e2e (catalogue → receive → order → deliver → unit economics).
