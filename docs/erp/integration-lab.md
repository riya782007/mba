# Provider sandbox

Open **ERP → Reports → Provider sandbox** as an owner or admin. Select **Reset demo** to start over. Closing the panel or leaving the tab also discards this run. The sandbox uses a fictional Mumbai shop, a fixed date, one synthetic order and a sample marketing template. It holds the last eight events in memory. None of the controls reads or writes shop data, takes payment, contacts a provider or sends a message.

## Acceptance walkthrough

1. Choose **40 pieces** and import to see the stock warning. Switch to **24**, import and replay. Available stock should stay at 12 of 36. Cancel before invoicing to release the reservation. Reset and import 24 again.
2. Select **Bad GSTIN** and then **Test invoice**. The Bengaluru example should show ₹51,600 taxable, ₹2,580 IGST and ₹54,180 gross. Select **Test e-way bill** for the 980 km route. Repeating the invoice should keep the same test reference. After a reset, try 22 pieces to Pune to see equal central and state tax and a total below the sample e-way threshold.
3. Choose **Card** and **Timeout**. A second charge stays disabled while the result is unknown. **Wrong amount** leaves the attempt pending. **Check status** simulates approval and shows ₹53,061.18 after ₹948.15 in fees and ₹170.67 in tax on the fee. A decline allows another attempt. UPI has zero fees in this example.
4. With payment approved, queue an offer before opting in. It should be blocked. Opt in, queue, then withdraw consent. Delivery remains blocked even after opting in again until a fresh offer is queued. Simulate delivery once.

## Limits and launch checks

Test references have no statutory or payment value. The examples use the ERP apparel rates and the general e-way threshold. They assume an eligible B2B seller, regular cargo and sample merchant fees. Review applicable state rules, exceptions, invoice eligibility and current rates with the business and its tax adviser before launch.

Live connectors remain separate work. Use official provider test accounts first. Verify seller and SKU mapping, webhook authentication, durable deduplication, tenant and device binding, retries after restart, reversals and reconciliation. Check IRP and e-way acknowledgements, signed document handling, cancellations and validity with the selected GST provider. Confirm approved WhatsApp templates, purpose-specific consent, suppression on withdrawal and delivery receipts. Require terminal certification and settlement matching with the merchant's acquirer before enabling live payments.
