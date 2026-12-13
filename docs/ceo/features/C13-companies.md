# C13 — Companies (optional, off by default)

**Depends on:** C06, C11. **Background:** Rungnna (`riya782007/rungnna` `docs/companies.md`) lets one owner run several firms; Blythe Diva and Aggarwal do not need it.

## Why some shops need it

A trader often runs two or more registered firms (e.g. a proprietorship and a family member's firm, or a second shop/branch), each with its **own GSTIN, bill details, numbering and books**, while selling the same designs. Tally and Busy keep one company per legal entity; Invock does the same per business. Without companies, such a trader needs two separate CEO accounts and enters every design twice.

## Design

- Off by default; Settings › Companies → "I run more than one firm" turns it on (Business plan).
- Each company: name, GSTIN, address, bank, UPI, document series code (`AJ`), terms; created by copying the main company's settings.
- **Shared**: design list (catalogue), customers and suppliers. **Per company**: stock, bills, purchases, payments, khata balances, day close.
- Moving goods between companies = **stock transfer** (challan/invoice as the CA advises), owner only.
- Staff are allowed per company; a counter is tied to one company; a person who works in two sees a company picker at sign-in. The owner sees all companies and a combined view.
- **Never built:** hiding a company or its sales from the owner's combined view, reports or inspection; reduced amounts.

## Acceptance

- RLS: a counter tied to company A cannot read or write company B's bills/stock (tests).
- Bill numbers carry the company code and never clash.
- Transfer moves stock out of A and into B atomically with documents on both sides.
- Combined reports equal the sum of companies.

## Out of scope

Separate legal accounting books / balance sheets (Tally export later).
