# C07 — Labels studio

**Depends on:** C05 (C06 for box-QR scanning end-to-end). **Read:** `docs/ceo/04-labels.md` in full.

## Goal

Any shop prints its own kind of sticker — barcode, QR, box QR — on its own printer, in its own layout, with its own secret price code, without help.

## Scope

1. Packages: `packages/labels` (payload builders/parsers, QR sizing, Code-128, SVG renderer, TSPL text + bitmap, PDF), `packages/pricing` (price/cost code encode/decode, margin rules), `packages/scan` (tolerant parser incl. old-software formats and keyboard corruption). Pure TS, 100% unit-tested on ported fixtures.
2. **Label designs** page: create from presets (`04` §3), choose kind and payload mode, toggle/order fields, price code method and key, live preview = print.
3. **Print labels** page: queue from designs/variants (qty defaults to stock), quick line entry, box-QR maker, reprint from history; test row first, then batches of 60 with Print next/Stop; max 5,000.
4. **Printers** (Settings › Labels & printers, per counter): path (browser PDF / TSPL USB / Serial / Bluetooth / QZ Tray), dpi, darkness, speed, offsets with nudge buttons, test print. Stored server-side per device.
5. **Print queue across devices**: a job created on a phone can be printed from a chosen shop PC (badge on that PC).
6. **Old stickers**: Settings › Labels › Old stickers: pick a known format (Invock-style `~`) or teach a pattern from a scan; unknown scans logged for teaching.
7. Metering: stickers printed per month per shop (plan limit, C03).

## Acceptance

- Ported tests pass: Rungnna QR sizing (ECC choice at 203 dpi), payload round-trips, `~` parser incl. corrupted variants; Aggarwal price code (`A7{w}7{r}51`), group QR parse (`GRP-`, `BOX:`, `/g/`).
- Visual snapshots: each preset renders identically in preview SVG and PDF.
- TSPL output byte-for-byte matches fixtures for 2 templates.
- e2e: create QR template with letter price code → print 24 from designs → history shows job → reprint 2.
- A box QR printed here, scanned at C06, adds N pieces.

## Out of scope

Android native Bluetooth plugin (later), ZPL (no Zebra in use yet).
