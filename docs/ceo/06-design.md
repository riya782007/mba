# CEO — 06 Design standard (every screen)

The owner's instruction: **an incredibly designed UI.** Our shops already love their apps; CEO must feel better than all three on day one. This file is the bar every pull request is reviewed against.

## 1. Feel

- **Calm, premium, fast.** Warm off-white background, deep ink text, one accent colour (the shop can pick it in Settings; default a jewel tone), generous spacing, rounded 12–16 px cards, soft shadows only on things you can lift. No clutter, no walls of tables without breathing room.
- **Jewellery, not accounting.** Design photos are first-class: thumbnails in search results, bill lines (optional), catalogue grids. Money is large and clear.
- **Speed you can feel.** Every tap responds in < 100 ms (optimistic UI, skeletons not spinners), pages load in < 1 s on a shop laptop, nothing jumps after it loads.

## 2. Type, colour and size

- Inter (Latin) + Noto Sans Devanagari (Hindi), self-hosted. Numbers tabular (`font-variant-numeric: tabular-nums`) so columns line up.
- Base 16 px; **large-text mode** (× 1.25) for older owners (Aggarwal's senior-friendly scale proved it is wanted). Touch targets ≥ 44 px.
- Contrast WCAG AA minimum; never colour alone for meaning (icons + words).
- Light theme default; dark theme for the counter at night (setting).

## 3. Components

Build a small design system in `packages/ui` first (C02) and use only it: Button (primary/secondary/quiet/danger), Input with inline validation, Money input (₹, paise-safe), Qty + unit stepper, Search with typeahead + photo, Sheet/Drawer, Dialog, Toast with Undo, Tabs, Data table (sticky header, keyboard nav, virtualised for 10k rows), Empty state (illustration + one clear action), Badge, Stat tile, Status chip, Keyboard-hint chip. Storybook with every state (loading, empty, error, disabled, Hindi).

## 4. Interaction rules

- One primary action per screen, visually obvious.
- Undo instead of "Are you sure?" wherever the action is reversible; confirmation only for money-destroying actions (void, delete), and those name exactly what will happen.
- Errors say what happened and what to do, in the user's language, next to the field.
- Every list has search, sensible default sort and an empty state that teaches.
- Motion: 150–200 ms ease-out for sheets and toasts; respect "reduce motion".

## 5. Review gate

Each UI pull request includes: screenshots in EN and HI, desktop 1366×768 and phone 360×800, light and dark, large-text mode; a short screen recording of the main flow; Lighthouse a11y ≥ 95. The reviewer rejects screens that look like an admin template.
