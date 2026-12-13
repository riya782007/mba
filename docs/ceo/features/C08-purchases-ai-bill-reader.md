# C08 — Purchases and the AI supplier-bill reader

**Depends on:** C07. **Read:** `docs/ceo/04-labels.md` §5; `docs/ai/02` AI rules; Rungnna `api/purchase-photo.ts`, `src/components/PurchasePhoto.tsx`, `src/lib/purchase-photo.ts`, `src/lib/billCheck.ts`.

## Goal

Photo of a supplier's bill → lines read by AI → owner checks → stock in → priced stickers printed. Rungnna's proven flow (72 of 90 bills), for every shop.

## Scope

1. **Suppliers**: name, phone, GSTIN, terms (rate divisor, less %, bill multiplier), opening balance, payments, payables.
2. **Purchase bill**: supplier, bill no, date, lines (design or new design, colour, unit, qty, pack, cost, supplier Sr.), extras, discount, GST; save → stock in → stickers queued (`floor(qty/pack)` + partial, × copies).
3. **AI reader** (feature `ai_bill_reader`, plan-metered): up to 3 pages; provider order Gemini → OpenAI → Groq via `packages/ai`; prompt and rules ported from Rungnna `api/purchase-photo.ts` (ditto marks, `23x252`, box/pcs columns, group subtotals, never guess selling rates); if fewer rows than `lines_on_bill`, re-read in 2–6 strips with the page for headings; proofread pass; **bill arithmetic check**; review grid shows photo beside lines with mismatches highlighted. Nothing is saved until a person approves.
4. **Manual quick entry** (no AI, offline): Enter copies the line above, Ctrl+Enter saves and prints.
5. Purchase returns (stock out, payable reduced). Purchase delete only by owner with audit (reverses stock).
6. Every AI call logged (`ai_call`: org, task, provider, tokens, cost paise, ms, ok) — server only, signed-in staff only, never anonymous.

## Acceptance

- 10 anonymised real bill photos (fixtures supplied by the owner) → ≥ 90% of lines correct before human edits; arithmetic check flags any total mismatch.
- No AI endpoint callable without a session (test).
- Approve → stock rises by pieces, stickers queued with correct counts and price code.
- Plan limit on AI reads enforced.

## Out of scope

Supplier payments by bank API.
