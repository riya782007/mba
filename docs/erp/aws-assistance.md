# Shop assistance and AWS rollout

Amazon Bedrock is the default bill reader and dashboard provider. Alternatives require the shop owner to opt in. All other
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

| Area              | What the trader can do                                                                                         | Limits                                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Billing POS       | Search Hindi, English and Hinglish retail terms or dictate a query                                             | Requires on-device recognition and an installed language pack for speech. Choose an item manually.             |
| Purchase planning | Compare recent demand, availability and incoming stock with a seasonal percentage change                       | The buyer supplies the seasonal assumption. The scenario uses no fitted seasonal model.                        |
| Dashboard         | Ask a short question about sales, margin, stock or amounts owed for the selected period                        | The service picks topics automatically. The ERP displays its own facts. Unrecognised topics produce no answer. |
| Finance           | Inspect short, excess or missing settlements, bank matching, repeated references and inconsistent net payments | Current result set only. No payment or ledger entry is made by the check.                                      |
| Stock             | Review highest-value idle items and suggested transfer destinations                                            | A new or seasonal item can have zero sales. Verify demand before moving it.                                    |
| Website           | Search designs and select one to review its description, article, category and channels                        | Local bilingual copy template. Review claims and publish through the existing workflow.                        |
| GST               | Inspect reasons and next steps for reconciliation exceptions                                                   | A person must validate input tax credit eligibility and filing.                                                |
| CRM               | Draft consent-based follow-ups and positive-balance Khata reminders                                            | Recheck contact permission and payment status before sharing. No messaging provider is called.                 |
| Marketplace       | Compare seller SKUs and check overselling exposure in the integration lab                                      | Simulation only. Ambiguous matches require review. No live seller account is connected.                        |
| Manufacturing     | Compare material use with the bill of materials and the completion rate with a promised date                   | Variance is a warning. Delay uses observed throughput, with insufficient history flagged.                      |
| Staff             | Search English and Hindi help for the current ERP screen and other permitted screens                           | Reviewed instructions for 21 screens. Help grants no additional permissions.                                   |

## Connect a reader for one test shop

1. On the API server use sensitive variables, never a browser prefix. Set the key only for providers in use. Replace disabled placeholders and redeploy the API. Never paste keys into the Labels code field, tickets or chat.

   | Provider      | Key on mba-api     | Optional model override |
   | ------------- | ------------------ | ----------------------- |
   | Google Gemini | `GEMINI_API_KEY`   | `GEMINI_MODEL`          |
   | DeepSeek      | `DEEPSEEK_API_KEY` | `DEEPSEEK_MODEL`        |
   | OpenAI        | `OPENAI_API_KEY`   | `OPENAI_MODEL`          |
   | Groq          | `GROQ_API_KEY`     | `GROQ_VISION_MODEL`     |
   | Meta Llama    | `META_API_KEY`     | `META_MODEL`            |

   Meta Llama requires its own API account. Never supply WhatsApp access tokens. Check the model supports photos and verify current plan, retention, training terms, quotas and spend limits. Provider aliases can change. A key is no guarantee of free use.

2. `AI_PROVIDER=bedrock` enables live mode. External adapters additionally require `LABEL_EXTERNAL_AI`, `LABEL_PROCESSING_APPROVED` and `AI_ALLOW_CROSS_REGION` all set to `true`. Otherwise only the configured AWS option is available in live mode. Leave live mode off for local tests. The server never sends a bill just because a key is present.
3. In **Labels → Settings → Shop rules**, the owner enables **Read bills from photos** and saves. For an existing shop, **Update permission** allows automatic external processing. Earlier consent stays limited to Bedrock. External services may process bills and requested reports outside India. Use synthetic or redacted examples.
4. After approving any charges, choose **Test sample**. Confirm one call with a synthetic ring priced at ₹100 × 2. A tick requires the correct quantity, rate and amount. No purchase or label is posted. Verify handwriting separately against a human transcription.
5. To stop sending bills and reports to external alternatives, clear **Read bills from photos** and save. Setting the shop AI access level below full also disables Bedrock.

## How the server routes a request

- Start routine photos with DeepSeek Flash. Prefer Gemini for long slips (height over 1.35 times width) or ten or more expected rows. The other is the first backup. Groq is next for ordinary bills and OpenAI for dense bills. `AI_PHOTO_ORDER` orders remaining configured options when these are unavailable. The server tries at most three services sequentially for a bill. An explicit moderation block stops the chain. Once a draft is readable, only that service handles the follow-up checks.
- Short dashboard questions use Groq for topic selection. Summaries start with DeepSeek, with Meta Llama next if configured. Questions and summaries use at most one service per click. The ERP always supplies the figures.
- When both leading options have positive `LABEL_<PROVIDER>_PAISE_PER_MILLION` estimates, the cheaper of the two goes first. Unknown prices remain unknown. These are starting priorities for a pilot. They do not establish accuracy or guaranteed lowest cost. Provider credits and actual rates require independent review.
- On a warm API instance, rate limits pause that service for 60 seconds, server failures for 20 seconds, and rejected credentials, billing or model errors for five minutes. No shop content is cached.

## Activation and acceptance

- Before release, verify the workload account, Bedrock model access, service quotas and prices.
  Verify the deployment's OIDC trust and least-privilege `AWS_ROLE_ARN`. Keep credentials
  out of the browser, repository and logs. Use `AI_PROVIDER=bedrock`, an approved Indian
  `AWS_REGION` and an India-only vision-capable `AI_TEXT_MODEL_ID`. For an India-only deployment, leave
  `AI_ALLOW_CROSS_REGION` off. An authenticated AWS connector alone does not configure the API.
- Only use a consented test shop with full AI access and the appropriate entitlements.
  Bill reading uses the Labels permission and allowance. Each photo pass, crop, proofread and
  diagnostic reserves a call. A bill with fallbacks and checks may use up to seven calls. Trial allowance is 30 calls.
  Paid limits are bounded by the server allowance. Cost estimates are indicative. Unknown external rates leave estimated cost empty.
- Dashboard questions send the typed question and available topic keys. Avoid personal details.
  Summary generation sends report sentences. The shared limit is 40 attempts per shop in a rolling
  24 hours. The SDK makes a single attempt per request. Limits do not replace provider budgets or cost alerts.
- Test first with synthetic slips and then consented, anonymised examples independently transcribed
  by a trader. Include Hindi numerals, missing and repeated serials, ditto marks, poor lighting,
  mixed packs and a wrong total. Track missed rows, false matches, exact values in paise, review
  time and calls per approved bill. Verify retries cannot duplicate a receipt or print a batch.
  SDK simulations establish software behaviour only. Live handwriting accuracy, hardware output,
  service availability and actual cost require a separate pilot.
