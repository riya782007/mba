# C04 — Settings: business, documents and printing

**Depends on:** C03. **Read:** `docs/ceo/03-documents-and-printing.md` in full.

## Goal

Everything that differs between shops is a setting, so one product fits all of them without custom code. Billing (C06) and labels (C07) only read these.

## Scope (Settings pages, owner/admin with `settings.manage`)

1. **Business**: name, address, city, state, PIN, phone, email, GSTIN (validated, state from code), PAN (optional), composition scheme yes/no, logo, UPI ID for payment QR (validated `x@y`), bank details (optional, shown on bills if on).
2. **Documents & printing**: per document type (estimate, cash memo, tax invoice, bill of supply, challan, return): on/off, title text (EN/HI), series prefix, default print format (A4/A5/80/58), copies, terms text, which fields show (salesperson, photos, bank, UPI QR, previous balance, bag count, category grouping + price sort), footer text. Live preview with sample data. Compliance note per `03-documents-and-printing.md` §1.
3. **Units & pricing**: units in use with pieces-per-unit (PCS 1, PAIR 2, SET n, PACKET n, CARD n, DOZEN 12, BOX n), default GST rate 3% and HSN 7117 (editable), price lists (retail, wholesale), margin rule (multiply/divide/percent, rounding 0/1/5/10/50/100, nearest/up, "even rate"), discount limit per role (used by C06).
4. **Counters**: list registered devices, name them, set their bill-series code (C1, C2…), revoke.
5. Settings history: every change audited (who, when, old → new).

## Data

`shop_profile`, `document_setting` (org, doc_type, json), `unit` (org, code, pieces), `price_rule` (org, json), `device` (org, name, series_code, last_seen, revoked_at). All RLS.

## Acceptance

- Preview of each document type renders all toggles correctly (visual snapshot per format).
- Invalid GSTIN/UPI rejected with a clear message (EN/HI).
- Pricing rule unit tests port Rungnna `src/lib/pricing.ts` cases (×2.5 round ₹5, even rate, < ₹20 rounding).
- Non-owner without `settings.manage` gets 403 and sees no Settings group.

## Out of scope

Label templates (C07 owns Labels & printers settings), companies (C13).
