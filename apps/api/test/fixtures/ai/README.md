# Bill and label checks

Generate ten synthetic bills and five stickers in memory. No shop account, invoice, customer file, credentials or image upload is needed for the offline run. Hindi rendering needs a Devanagari font. The pen strokes are simulated.

Run `pnpm --filter @mba/api exec tsx test/fixtures/ai/check.ts` to check the reference data. The test suite injects a missing row, wrong prices, extra label fields and an arithmetic error. Reference counts check the scorer itself. They do not measure recognition accuracy.

## Optional server test

Only run with approval for external processing and cost. Use the existing approved server environment. Never put credentials into a command. The script requires both `AI_LIVE=1` and `--live` and obeys the deployment's external processing switches. The default is one synthetic bill through DeepSeek. Add `--vertex` to test the keyless Google route in its trusted environment.

```sh
AI_LIVE=1 pnpm --filter @mba/api exec tsx test/fixtures/ai/check.ts --live
```

Adding `--suite` sends at most 15 requests to that one service, once per fixture. The runner stops at the first transport or service failure, including HTTP 402. It reports cumulative requests and provider-reported tokens after each request. Missing usage data may understate costs. Keep a separate count across invocations. This operator diagnostic never posts to a shop, books a purchase or charges a shop allowance.

A score compares ordered rows against printed evidence. One omitted or extra row affects every field in that row. Check amounts in integer paise and article numbers with leading zeroes. Inspect mismatches in the original sample before drawing conclusions about prompts. Real handwriting still needs supervised testing.
