# Shop assistance and AWS rollout

This branch uses Amazon Bedrock for the optional bill reader and management dashboard. All other
suggestions work with local rules, browser capabilities or the shop's existing records. No new
database migration, provider account, payment, marketing send or production change is required to
test the local features.

## Start with a supplier delivery

**Choose one receiving workflow per delivery.** Use Labels → Purchase for shop stock and a sticker
batch. Use ERP → Purchasing for a goods receipt against an order. Comparing a photo creates
neither. Posting the same delivery separately in both workflows can double count inventory.
The receipt check covers ERP goods receipts with a vendor reference. It cannot identify every
duplicate across the two systems.

1. Photograph the entire slip, including the top and bottom rows. In Labels, enter the number of
   merchandise lines when known. Check the vendor, invoice number, date and rack.
2. Compare the numbered lines with the image. Devanagari digits and Indian grouping are accepted
   in numeric fields. Article codes keep leading zeros. The reader can retry overlapping strips
   when a count or a short serial gap suggests missing lines. Ambiguous overlaps retain the original
   draft. Conflicting item readings require manual correction.
3. Verify quantity × unit cost, amount, pack conversion, discounts, tax, freight and final total.
   The reader checks printed quantities by unit separately from the number of pieces or stickers.
   Check every suggested correction against the paper. If the paper has deductions or charges
   outside the supported fields, reconcile manually before saving.
4. Review confirmed supplier variants by article and colour. An exact supplier article lookup
   can find old variants outside the 100 recent stock positions. Up to four variants are shown.
   Name-only hints use recent stock and saved supplier defaults. No model training or cross-shop
   matching occurs. Review the pack and price on every delivery.
5. For ERP receipt review, select a vendor, open **Match supplier invoice to open orders** and use
   a photo or paste SKU, quantity and unit price. Photo comparisons require matching supplier,
   unique articles, an independent line count, consistent amounts and exact whole-paise
   conversions to PCS. The comparison uses recent approved orders in the selected entity.
   Confirm the site, invoice date, bill reference and actual goods before saving. The same
   reference for a supplier in an entity and April–March receipt year requires explicit split
   delivery confirmation. Missing references cannot protect against re-entry.
6. In Label & Printer Studio, compare a sticker photo on the device. Compatible browsers can
   identify a single Code 128, EAN-13 or QR code. Measure the stock in mm and select the
   corresponding roll, gaps, columns, DPI and printer. A photo cannot establish physical size.
   Print one actual-size sample and scan it at the intended counter before approving a batch.

## Other workflows

| Area              | What the trader can do                                                                                         | Limits                                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Billing POS       | Search Hindi, English and Hinglish retail terms or dictate a query                                             | Requires on-device recognition and an installed language pack for speech. Choose an item manually.       |
| Purchase planning | Compare recent demand, availability and incoming stock with a seasonal percentage change                       | The buyer supplies the seasonal assumption. The scenario uses no fitted seasonal model.                  |
| Dashboard         | Ask a short question about sales, margin, stock or amounts owed for the selected period                        | Bedrock selects supported topics. The ERP displays its own facts. Unrecognised topics produce no answer. |
| Finance           | Inspect short, excess or missing settlements, bank matching, repeated references and inconsistent net payments | Current result set only. No payment or ledger entry is made by the check.                                |
| Stock             | Review highest-value idle items and suggested transfer destinations                                            | A new or seasonal item can have zero sales. Verify demand before moving it.                              |
| Website           | Search designs and select one to review its description, article, category and channels                        | Local bilingual copy template. Review claims and publish through the existing workflow.                  |
| GST               | Inspect reasons and next steps for reconciliation exceptions                                                   | A person must validate input tax credit eligibility and filing.                                          |
| CRM               | Draft consent-based follow-ups and positive-balance Khata reminders                                            | Recheck contact permission and payment status before sharing. No messaging provider is called.           |
| Marketplace       | Compare seller SKUs and check overselling exposure in the integration lab                                      | Simulation only. Ambiguous matches require review. No live seller account is connected.                  |
| Manufacturing     | Compare material use with the bill of materials and the completion rate with a promised date                   | Variance is a warning. Delay uses observed throughput, with insufficient history flagged.                |
| Staff             | Search English and Hindi help for the current ERP screen and other permitted screens                           | Reviewed instructions for 21 screens. Help grants no additional permissions.                             |

## Activation and acceptance

- Keep `AI_PROVIDER` unset or `fake` in local environments except when mocking the AWS SDK.
  When Bedrock is unavailable, manual entry and reports remain available. Deploying this version
  without working Bedrock access disables any previous third-party photo or summary fallback.
- Before release, verify the workload account, Bedrock model access, service quotas and prices.
  Verify the deployment's OIDC trust and least-privilege `AWS_ROLE_ARN`. Keep credentials
  out of the browser, repository and logs. Use `AI_PROVIDER=bedrock`, an approved Indian
  `AWS_REGION` and an India-only vision-capable `AI_TEXT_MODEL_ID`. Leave
  `AI_ALLOW_CROSS_REGION` off. An authenticated AWS connector alone does not configure the API.
- Only use a consented test shop with full AI access and the appropriate entitlements.
  Bill reading uses the Labels permission and allowance. Each photo pass, crop, proofread and
  diagnostic reserves a call. A long bill may use up to five calls. Trial allowance is 30 calls.
  Paid limits are bounded by the server allowance. Cost estimates are indicative.
- Dashboard questions send the typed question and available topic keys. Avoid personal details.
  Summary generation sends report sentences. The shared limit is 40 attempts per shop in a rolling
  24 hours. The SDK makes a single attempt per request. Limits do not replace AWS cost alerts.
- Test first with synthetic slips and then consented, anonymised examples independently transcribed
  by a trader. Include Hindi numerals, missing and repeated serials, ditto marks, poor lighting,
  mixed packs and a wrong total. Track missed rows, false matches, exact values in paise, review
  time and calls per approved bill. Verify retries cannot duplicate a receipt or print a batch.
  SDK simulations establish software behaviour only. Live handwriting accuracy, hardware output,
  service availability and actual cost require a separate pilot.
