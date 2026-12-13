# P1 — AI Labels: supplier-bill photo → priced stock → printed stickers (port of Rungnna)

**Depends on:** P0. **Reference repo:** `riya782007/rungnna` at commit `dedb443` (10 Dec 2026). Clone it read-only next to this repo. **Read before planning:** its `docs/printing-and-purchase-label-trial.md`, `docs/sticker-printing-setup.md`, and every test file listed in §4.

## Goal

Exactly what Rungnna's shop uses every week (18,706 stickers in 8 weeks; 72 of 90 purchase bills read by AI), for any shop that unlocks `ai_labels`. Same behaviour, same safeguards, now multi-tenant and server-backed.

## 1. Port map (reference file → where it goes)

| Rungnna file                                                                                                                                                                                            | Lines  | Becomes                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------- |
| `src/lib/purchase-photo.ts`, `api/purchase-photo.ts`, `api/ai.ts`, `src/lib/ai.ts`                                                                                                                      | 845    | `packages/ai` task `read_purchase_bill` (prompt, provider chain, strip re-read, proofread, timeouts) + `apps/api` route |
| `src/lib/billCheck.ts`                                                                                                                                                                                  | 203    | `packages/labels/billCheck.ts` (arithmetic check of the read bill)                                                      |
| `src/lib/purchase-quantities.ts`, `src/lib/purchase-labels.ts`, `src/lib/labelBatches.ts`, `src/lib/label-order.ts`                                                                                     | 204    | `packages/labels` (packs, sticker counts, batching, ordering)                                                           |
| `src/lib/pricing.ts`, `src/lib/label-cost-code.ts`                                                                                                                                                      | 271+   | `packages/pricing` (margin rules, rounding, even rate, cost code encode/decode)                                         |
| `src/lib/parse.ts`                                                                                                                                                                                      | 226    | `packages/scan` (payload build/parse incl. old `~` stickers and keyboard corruption, `newCode()`)                       |
| `src/lib/label-artwork.ts`, `label-tspl.ts`, `label-bitmap.ts`, `printing.ts`, `qz.ts`, `escpos.ts`, `rackLabel.ts`, `verified-labels.ts`, `bag-labels.ts`, `label-darkness.ts`, `legacy-label-copy.ts` | 1,446+ | `packages/labels` render (SVG/PDF), TSPL text + bitmap, QZ Tray, ESC/POS; browser print in a separate document          |
| `src/components/PurchasePhoto.tsx`                                                                                                                                                                      | 1,283  | `apps/web` Purchase → "Read bill photo" review screen (same fields, same flow)                                          |
| `src/pages/Labels.tsx`, `StickerQuickBar.tsx`, `ReplacementLabels.tsx`, `BagLabels.tsx`, `CartonPrint.tsx`, `RackPicker.tsx`, `src/pages/Racks.tsx`                                                     | 1,915  | `apps/web` Labels pages (print queue, quick line, reprint/replacement, bag, carton, rack labels)                        |
| `public/vendor/qz-tray/*`, `desktop/main.cjs`, `mobile/android-src/RjPrintPlugin.java`                                                                                                                  | —      | Self-host QZ Tray JS; desktop/Android printing stays out of scope for P1 (browser + QZ first)                           |

The IndexedDB transaction in Rungnna ("product, purchase, stock, movements, numbering, outbox and draft clearing are one local transaction") becomes **one Postgres function** `record_purchase_with_labels(org, payload)` that does the same in one transaction and returns the print batch.

## 2. Behaviours that must survive the port (each is a test in §4)

- **AI chain:** OpenAI → Gemini → Groq (vision); skip a provider with no key; fall through on no-credit/refusal/rejected answer; retry Groq once without the parameter it refuses; when all fail, one plain-language message naming which account to fix; a "test every provider" button. 45-second timeout. Newest plain Flash model picked automatically; works when fixed model names disappear.
- **Reading rules:** ditto marks, `23x252`, box/pcs columns, group subtotals; **never invent selling rates or packaging conversions**; ambiguous boxes/dozens need an explicit choice; re-read in strips when fewer rows than the bill's line count; proofread pass; arithmetic check flags wrong numbers ("catches an AI that answers but reads the number wrong").
- **Pricing:** fill missing selling rates from the shop's rule (e.g. +124% → ₹524.16/pack → ₹43.68/pc → ₹44); never change a printed rate; under ₹20 round up to the next 20 paise; "even rate" (75 → 76); printed rate = QR rate = billed rate; wholesale/dealer bills use the printed rate; cost code keeps paise and decodes back.
- **Quantities and stickers:** pieces per pack from unit, pack column or dozen ("13 packs at ₹414 → 156 pcs at ₹34.50, 13 stickers X12"); odd packet gets its own sticker; sticker count defaults to packets, override persists without changing stock; zero stickers allowed; bulk-set 26 packet sizes at once, all-or-nothing validation; supplier defaults recovered without overwriting manual edits.
- **Articles:** article = item + rate (same name at another rate is another article); two identical lines stay two lines (own Sr., bill order) but one product; re-buying same item at same rate matches the existing product; never touches an article the bill printed; an article in another unit still saves and keeps its unit.
- **Save:** one transaction; **a repeated supplier bill cannot take stock twice**; rollback on rack validation failure or a conflicting later line; tax/freight go to supplier payable, not item cost; oversized label batches rejected **before** stock is committed; only owners or roles granted `purchases.ai_save` can save.
- **Printing:** separate print document (waits for fonts/images, keeps content until afterprint); default one test row, then whole-row batches (never end mid-row), "0 = all at once"; caps the waste of a "1000 for 100" mistake at the test row; identical stickers grouped into one TSPL command; no automatic reprint after an error (a partly accepted job would duplicate); third sticker stays inside the printer; device defaults migrate but hand-set values stay; any change to where ink lands requires a new test print; Hindi/Unicode only through browser/bitmap.
- **Sticker content:** purchase labels carry the bill line Sr. small beside the cost code; real sticker fields in the preview, and the preview never becomes the thing that prints.

## 3. Multi-tenant changes (do not copy as-is)

- Shop settings replace Rungnna constants: shop name on sticker, cost-code key/method, pricing rule, sticker preset, printer per counter (stored server-side), rack list, supplier defaults.
- AI endpoint requires a session with `ai_labels` unlocked; every call logged in `ai_call` (org, provider, tokens, cost, ms, ok) and counted against the plan; keys server-only.
- Photos in a private bucket per org, signed URLs, deleted after 90 days unless the owner keeps them.

## 4. Tests to port (all must pass)

`tests/purchase-photo.test.ts`, `ai-chain.test.ts`, `purchase-photo-api.test.ts`, `purchase-quantities.test.ts`, `purchase-packs.test.ts`, `purchase-labels.test.ts`, `pricing.test.ts`, `label-cost-code.test.tsx`, `sticker-rate.test.ts`, `retail-discount.test.ts`, `parse.test.ts`, `old-stickers.test.ts`, `legacy-label-copy.test.tsx`, `label-batches.test.tsx`, `label-order.test.ts`, `label-print.test.ts`, `label-tspl.test.tsx`, `label-bitmap.test.ts`, `label-darkness.test.tsx`, `printing.test.ts`, `print-document.test.ts`, `escpos.test.ts`, `qz.test.ts`, `rackLabel.test.ts`, `rack-picker.test.ts`, plus the browser checks in `scripts/*purchase*`, `sticker-browser-check.mjs` as Playwright e2e. Add: RLS leak test, plan-lock test, repeated-bill idempotency under two concurrent saves.

## Acceptance

- All ported tests green; Playwright: upload the fixture bill photo (mocked AI) → review → Save purchase & print → stock rises by pieces, batch has the right sticker count, second save of the same bill is refused.
- A live run with one real anonymised bill (owner supplies) documented in the PR with screenshots.

## Out of scope

Billing scan (P2), catalogue UI beyond what purchase needs (P3), Android/desktop wrappers.
