# CEO — 02 Menu and Onboarding

## 1. Principles (why the menu looks the way it does)

The shops open the same 3–4 screens hundreds of times a day. The menu is designed so those screens are always one tap away and everything else stays out of the way.

1. **Order by how often it is used, not by how a programmer groups data.** Evidence: billing is used most, labels second (see `01-master-context.md` §3). So Billing and Labels sit at the top, Settings and Roles at the bottom.
2. **One primary action is always visible.** A filled **"New bill"** button sits above the menu (and as a floating button on phones). Inside Labels, **"Print labels"** is the primary action. People should never hunt for the thing they came to do.
3. **Recognition over recall.** Every item has an icon and a plain word in Hindi and English ("Bill / बिल", "Labels / स्टिकर"). No jargon like "Ledger" in the menu; say "Khata".
4. **Pull people back with what is waiting.** Small count badges show work that needs them: held bills, website orders to accept, payments due today, labels in the print queue. A badge is the reason to open the menu again; never show a badge for something that needs no action.
5. **Only show what this shop uses.** The menu is built from (a) the features the shop turned on during onboarding or in Settings and (b) the person's role. A feature that is off does not appear anywhere: menu, search, dashboard tiles or shortcuts.
6. **Groups fold, and remember.** Each group header folds/unfolds, remembered per person per device. The group holding the current page is always open. A search box at the top of the menu jumps to any page (and Ctrl+K opens the same search anywhere).
7. **Phones get a bottom bar.** Home · Bill · Labels · Khata · More. "More" opens the full menu as a sheet.
8. **The counter is keyboard-first.** F-keys and shortcuts for every counter action; shown on hover and in a "?" panel.

Reference: Blythe Diva's admin menu (`components/AdminNav.tsx` in `riya782007/Yogendra`) already does grouped, collapsible, searchable, permission-filtered navigation with badges. Port that behaviour; change the order and names to the table below.

> **Pending:** the owner will share a screenshot of the Explain.ai start page and dashboard as the reference for the onboarding questions and the first-run dashboard. When it arrives, the product lead will add §5 here. Build C02/C03 so the question set and layout are data-driven (config), so this can change without a rewrite.

## 2. The menu (default order)

| #   | Group (EN / HI)              | Items (in order)                                                                                                      | Shown when                      | Badge              |
| --- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------ |
| —   | **New bill** (button)        | Opens the counter                                                                                                     | `billing.sell`                  | —                  |
| 1   | Home / होम                   | Dashboard                                                                                                             | always                          | —                  |
| 2   | Billing / बिलिंग              | Counter (new bill) · Bills · Estimates · Held bills · Returns · Challans                                              | `billing.*`                     | Held bills         |
| 3   | Labels / स्टिकर               | Print labels · Label designs · Print history                                                                          | Labels on                       | Print queue        |
| 4   | Stock / माल                  | Designs · Add stock · Purchases · Suppliers · Stock moves                                                             | Catalogue on                    | —                  |
| 5   | People / लोग                 | Customers & khata · Staff                                                                                             | `customers.view` / `staff.view` | Payments due today |
| 6   | Reports / रिपोर्ट             | Sales · Items · Staff sales · Day close                                                                               | `reports.view`                  | —                  |
| 7   | Website / वेबसाइट             | Orders · Retail site · Trade site · Domain                                                                            | Website on                      | Orders to accept   |
| 8   | Settings / सेटिंग              | Business · Documents & printing · Labels & printers · Units & pricing · Counters · Companies (if on) · Plan & payment | owner/admin                     | —                  |
| 9   | Roles & permissions / अधिकार | Roles · Who has which role                                                                                            | owner                           | —                  |

Below the groups: shop name and plan, person name, language switch (EN/हिं), large-text toggle, sign out.

## 3. Onboarding: from sign-up to "my software" in under 5 minutes

Goal: a shop owner who has never seen CEO reaches a working counter and prints a first label without help.

**Step 1 — Sign up.** Phone or email with OTP (Cognito, already built). Name only. No password to invent.

**Step 2 — Choose a plan and pay.** Plan cards (Free, Basic, Pro, Business) with monthly/yearly toggle. Free goes straight on. Paid plans start a **14-day trial** through Razorpay Subscriptions (UPI AutoPay mandate or card); the shop is charged when the trial ends. The page shows exactly what each plan includes today and nothing else.

**Step 3 — Shop basics (one screen).** Shop name · market/city · phone · "Are you GST registered?" (yes → GSTIN; state is read from the GSTIN's first two digits; format checked) · logo (optional, can skip).

**Step 4 — Five questions, one per screen, big tappable cards, Back always available.** Each answer switches features and defaults on. Store the answers; they can all be changed later in Settings.

| #   | Question                              | Choices                                                                                 | What it sets                                                                                                                           |
| --- | ------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | How do you mostly sell?               | Wholesale · Retail · Both                                                               | Default document (wholesale → Estimate; retail → Cash memo / Tax invoice), price lists (wholesale/retail rates), trade-site suggestion |
| 2   | How do you mark your goods?           | Barcode sticker · QR sticker · Box QR (one sticker for a whole box) · I don't label yet | Label templates switched on, default symbology, box-QR billing                                                                         |
| 3   | What units do you sell in? (pick all) | Piece · Pair · Set · Packet · Card · Dozen · Box                                        | Units shown in catalogue/billing, pieces-per-unit defaults                                                                             |
| 4   | How many people bill or pack?         | Just me · 2–5 · 6–15 · More                                                             | Preset roles created, counter-PIN sign-in on/off, salesperson-on-bill on                                                               |
| 5   | Do you want a website?                | No · Retail shop site · Wholesale (trade) site · Both                                   | Website module on/off (C14), domain step later                                                                                         |

Optional last card: **"Do you use another software now?"** Invock · Tally · Busy · Excel · Paper · Other → offers import later (Settings › Import) and turns on "keep old stickers scanning".

**Step 5 — Printer check (skippable).** "Print a test sticker" on the chosen template. If it fails, show the printer help and continue anyway.

**Step 6 — Your dashboard.** The menu now shows only what they chose. A **"Get started" checklist** card on the dashboard: Add your first designs (or import) · Print your first labels · Make your first bill · Add your staff. Each item opens the right page; the card disappears when all are done.

Rules: never ask for anything the shop can't answer in 5 seconds; every step saves as you go (closing the tab resumes at the same step); no step is a dead end.

## 4. What the dashboard shows (C12 builds it; C03 shows the first-run version)

Top row tiles (today): Sales ₹ · Bills · Pieces sold · Cash / UPI received · Khata collected. Then: held bills (tap to resume), website orders to accept (if on), top 10 designs this week, designs running out, khata due. Each tile links to the page that explains it. A salesperson sees only their own sales.
