# CEO — 01 Master Context (read fully before any work)

## 1. Product in one paragraph

A **shop** (artificial / imitation jewellery wholesaler or retailer) signs up, pays, answers five questions and gets **its own software**: a counter that bills by scanning, a label studio that prints the shop's own stickers, a customer credit book (khata), staff with PINs, and simple reports. Shops that want it also get a retail website, a wholesale (trade) website and, rarely, several companies (separate firms with separate books). Everything a shop turns off disappears from its menu. The owner decides what each staff role can see and do.

## 2. Users

| Who                                            | What they do in CEO                                          | What they care about                                                 |
| ---------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------- |
| Owner (often 2 per shop: father/son, brothers) | Sets up, sees money, approves discounts/voids, prints, bills | Speed, control over staff, never losing a bill, seeing who sold what |
| Manager                                        | Bills, adds stock, prints labels, handles purchases          | Fast entry, no typing                                                |
| Salesperson                                    | Picks goods, makes estimates/bills                           | Big buttons, Hindi, no confusion                                     |
| Cashier                                        | Takes payment, closes the day                                | Cash/UPI totals that match                                           |
| Packer                                         | Packs and marks orders dispatched                            | A list of what to pack                                               |

Many are not computer-literate. **Hindi and English** everywhere. Phones and cheap Windows PCs. Shared counters. Internet drops.

## 3. Evidence from our three live apps (read-only aggregate queries, 5–6 Dec 2026)

|                     | Rungnna                                                                           | Blythe Diva (Yogendra)                              | Aggarwal                                          |
| ------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------- |
| Bills               | ~650 since Oct (580 wholesale estimates, avg 79 pcs)                              | 1,765 since 16 Jul, ~₹1.38 cr, avg 60 pcs, 10 lines | 2,368 since 7 Aug, ~₹2.54 cr, avg 24 pcs, 8 lines |
| Bill types          | Estimates dominate; GST invoices rare                                             | ~3 in 4 non-GST cash bills                          | 2,362 of 2,368 non-GST cash bills                 |
| Customer on bill    | ~494 bills with no party                                                          | 20%                                                 | 0%                                                |
| Salesperson on bill | —                                                                                 | 82%                                                 | 99.7%                                             |
| Labels              | 18,706 stickers in 8 weeks (QR); AI read 72/90 supplier bills                     | Barcode codes on 13,772 variants; label page used   | Box/group QR + piece QR                           |
| Busiest hours       | 11:00–18:00, Mon–Sat                                                              | 11:00–19:00, peak 14:00                             | 12:00–19:00, peak 14:00                           |
| Units sold          | PCS 3,896 · PAIR 986 · SET 127 · PACKET 45 · CARD 14 · DOZEN 9 · BOX 6 (products) | pcs/pair/set                                        | pc/pair/set/dozen/box                             |
| Unused              | Voice billing (0), RFID (0)                                                       | AI (0 calls)                                        | —                                                 |

**Conclusions the design must follow:** billing first, labels second; non-GST estimates/cash memos are the daily work; customer capture optional and one tap; salesperson attribution matters; mixed units with piece conversion; the counter must keep working offline; do not build voice billing or RFID.

## 4. Glossary (exact terms in code, UI and docs)

| Term                 | Meaning                                                                                          | Code                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Shop                 | The tenant. Owns plan, members, settings, data                                                   | `organization` (`org_id`) — keep the F02 name in code, say "Shop" in UI |
| Company              | Optional extra firm inside a shop with its own GSTIN, series and books (C13)                     | `company` (`company_id`)                                                |
| Counter              | A registered device that bills (PC, phone, tablet)                                               | `device`                                                                |
| Member / Staff       | A person with a role in a shop; staff sign in on a counter with a PIN                            | `org_member`, `staff`                                                   |
| Design / Product     | One catalogue item (photo, name, category)                                                       | `product`                                                               |
| Variant              | Colour/size of a design; has its own SKU and stock                                               | `variant`                                                               |
| SKU / Code           | The shop's product code printed on labels                                                        | `sku`                                                                   |
| Unit                 | PCS, PAIR, SET, PACKET, CARD, DOZEN, BOX; each has "pieces per unit"                             | `unit`                                                                  |
| Price code           | The shop's secret letter code for cost/price printed on labels                                   | `price_code`                                                            |
| Label / Sticker      | A printed tag: barcode, QR or box-QR                                                             | `label`                                                                 |
| Estimate             | A priced quote/rough bill, no tax, no legal effect; can be converted                             | doc type `estimate`                                                     |
| Cash memo            | A simple sale bill without GST lines (see `03-documents-and-printing.md` for when it is allowed) | doc type `cash_memo`                                                    |
| Tax invoice          | GST sale invoice (CGST/SGST or IGST)                                                             | doc type `tax_invoice`                                                  |
| Delivery challan     | Goods sent without sale (approval, job work, transfer)                                           | doc type `challan`                                                      |
| Return / Credit note | Goods back from a customer                                                                       | doc type `return`                                                       |
| Khata                | A customer's running credit balance                                                              | `ledger`                                                                |
| Held bill            | An unfinished bill parked at the counter                                                         | `bill.status = 'held'`                                                  |

## 5. Decisions (owner-approved; change here first)

| Topic                                   | Decision                                                                                                                                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosting                                 | Vercel (Pro, for commercial use) + one shared Supabase Postgres (Mumbai) with row-level security per shop. AWS only for Bedrock (AI in India), SES (email), S3 (backups).                                                 |
| Sign-in                                 | Amazon Cognito (already built, F03) for owners and invited members. Staff on a counter use a short PIN (hashed) on a registered device.                                                                                   |
| Payments for CEO itself                 | Razorpay Subscriptions on the owner's (Newvora's) Razorpay account. UPI AutoPay for charges ≤ ₹15,000; cards/netbanking above that.                                                                                       |
| AI providers                            | One AI layer (`packages/ai`): Gemini Flash first (bill photos), OpenAI fallback, **Groq** for short text tasks, Bedrock (India) where data must stay in India. AI drafts, a person confirms. Every call metered per shop. |
| Plans (proposed, test with first shops) | Free (labels only, 200 stickers/mo, 10 AI reads) · Basic ₹499/mo · Pro ₹1,199/mo · Business ₹2,499/mo. Yearly = 10× monthly. 14-day Pro trial.                                                                            |
| Messaging apps                          | **Do not build or mention any WhatsApp integration.** It needs Meta's approval and is a later plan. A generic "Share" button (device share sheet, link, PDF) is fine.                                                     |
| Promises                                | The app, website and sales material show only what the software does today. No "coming soon" claims to vendors.                                                                                                           |
| Websites                                | Optional per shop: retail site and wholesale (trade) site from one multi-tenant Next.js deployment on Vercel, custom domains via the Vercel domains API (`05-websites-and-domains.md`).                                   |

## 6. Never build, never copy

- **No hidden or reduced numbers.** Do not port Rungnna's "trade code" that shows estimate amounts divided by N, the "divide by factor" report, or any company/bill that is hidden from the books or from inspection. Every amount is recorded as it is; the owner sees everything.
- **Security problems found in the reference repos** (fix, never copy): anonymous AI endpoints; hard-coded entry codes ("rungnna 2026"); plaintext PINs/passcodes; public storage buckets; committed keystores; service-role key used in browser-reachable code; default passcode/OTP fallbacks; OTP returned to the browser; permissions read from a cookie; tables without RLS; GSTIN/PAN/bank details committed to a repo.
- **Unused features:** voice billing, RFID counting, floor TV, video call, Google Flow prompt builder.

## 7. Non-negotiable rules (in addition to `docs/ai/02-architecture-and-conventions.md`)

1. Every table has `org_id` with forced RLS; company-scoped tables also have `company_id`.
2. Money in paise as `bigint`. Quantities in pieces as `integer` plus the unit used. No floats.
3. A finalised bill is never edited or deleted; it is corrected by a return or a new bill. Voids keep the record and need permission.
4. Bill numbers are per series per counter (offline-safe), e.g. `EST/26-27/C1/0001`; never reused.
5. The counter works offline (IndexedDB outbox) and syncs when online; the server is the record for stock and money.
6. Every permission is checked on the server (`assertCan`), never trusted from the browser.
7. UI strings in Hindi and English from day one; large-text mode; every action reachable by keyboard at the counter.
