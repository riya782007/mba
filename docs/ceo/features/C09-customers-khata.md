# C09 — Customers and khata (credit)

**Depends on:** C06.

## Goal

Know who owes what, collect it, and capture customers without slowing the counter (today 0–20% of bills have a customer).

## Scope

1. Customer: name, phone (unique per shop), city, type retail/wholesale, GSTIN, address, credit limit, credit days, notes, photo (optional).
2. **Khata**: running balance from bills on credit, receipts, returns, opening balance; statement by date range (PDF, Share); FIFO allocation of receipts to bills (port Yogendra `record_payment` logic); advances.
3. **Receive payment** from the customer page or the bill (cash/UPI/bank, UPI QR).
4. **Due list**: who owes, how much, how old (0–30/31–60/60+), due today (menu badge).
5. At the counter: one tap "Add phone" (C06) and a **"match later" helper**: suggest likely customers for walk-in bills by phone/name on the bills list (owner confirms).
6. Reminder text the owner can copy, print or share (no automatic sending).

## Acceptance

- Ledger invariants (property tests): balance = sum(bill credit) − sum(receipts) − sum(returns) + opening.
- Credit over limit blocked unless `khata.give_credit` + owner approval.
- Statement PDF matches ledger for a seeded customer.

## Out of scope

Automatic messages to customers.
