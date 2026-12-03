# F02 post-merge review

An independent review ran against merge commit `73a7b93`. All eight F02 acceptance criteria have test coverage. Lint, type checking, 73 Vitest tests and six Playwright tests passed. The verdict was **request changes**, with two major findings and one minor finding.

| Severity | Finding and evidence | Follow-up |
| --- | --- | --- |
| Major | The money formatter assumes its input currency is in the exponent table. An untyped caller supplied EUR with 12,345 minor units and received €12,345.00. | Reject unsupported currencies at the public formatter boundary. Add an untyped-caller regression before the financial features use this package. |
| Major | The release runs F02 migration 0001 while F01 workers can still receive messages. Old workers cannot insert a receipt after the column rename and RLS change; a stalled rollout can send valid deliveries to the DLQ. | Drain F01 consumers before this migration, or use a staged compatible migration. Verify a pending delivery through the actual upgrade sequence. |
| Minor | A user belonging to A and B sees only A under withTenant(A). Membership listing through withUser returns both. The F02 specification describes broader visibility. | Confirm the intended scope and make the specification and multi-membership tests agree. |

The review recomputed equal thirds of ₹100 and 10% of −₹2.05 and obtained ₹33.34 + ₹33.33 + ₹33.33 and −₹0.21, respectively. The reviewer did not exercise a live Aurora account.
