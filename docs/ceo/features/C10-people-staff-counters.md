# C10 — People: staff, PINs, counters

**Depends on:** C01, C06.

## Goal

Shared counters with many staff: quick PIN sign-in on a registered counter, salesperson on every bill, staff sales visible to the owner.

## Scope

1. Staff list: name, phone, role, photo, active/left; invite as full member (Cognito) or **counter-only staff** (PIN only).
2. **Counter sign-in**: device registered by the owner (C04 Counters); staff picks their name and types a 4–6 digit PIN (Argon2id hash, rate-limited, lock after 5 wrong tries); auto sign-out after N idle minutes (setting); switching person keeps held bills.
3. Salesperson on bills (C06) and **staff sales**: per person per day/week/month, returns, average bill.
4. Owner can reset a PIN, deactivate a person (history kept).

## Acceptance

- PIN never stored or logged in plain text (test); brute force locked.
- A counter-only staff cannot open Settings, Roles or any page outside their role (API + UI).
- Staff sales report equals sum of their bills (fixture).

## Out of scope

Attendance and payroll (no shop uses them).
