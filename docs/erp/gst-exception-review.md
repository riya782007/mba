# Review supplier invoices before paying or claiming credit

Open **ERP → GST returns → GSTR-2B match**. Confirm the legal entity and month. Use the B2B section of a portal JSON file or a CSV containing these columns in this order. Amounts are rupees with up to two decimal places and no digit grouping. The last column is optional.

```csv
gstin,invoice,taxable,tax,ims
33AAPFU0939F1Z2,TK/2026/0042,3100.00,155.00,pending
```

Use one entity and month per file. Check the source period manually for CSV. For JSON, recipient GSTIN and return period are checked when present. Up to 5,000 invoices and 8 MB per file. Unsupported or invalid rows clear the previous result. Only B2B invoices are compared. Review amendments, credit notes, imports, cess and reverse charge separately. This comparison covers taxable value and combined IGST, CGST and SGST.

## How to read the report

- **Matched** compares normalized numbers within a supplier GSTIN with ₹1 tolerance on taxable value and total tax separately. A match does not establish eligibility for input credit. The optional IMS decision comes from the uploaded CSV, with accepted, rejected, pending or blank allowed. Pending and rejected rows and JSON invoices marked ineligible for credit remain under review even when amounts agree.
- **Ambiguous** keeps every affected row visible separately. Examples include repeated invoice numbers, collisions after normalizing separators and zeros, or multiple plausible candidates. The same trailing digits and amounts only suggest a possible number mismatch when the pairing is unique in both directions. Never claim a document twice.
- **In books only** and **In file only** describe the comparison. They cannot prove a filing failure or an unrecorded supply. Confirm the period, original invoice, receipt, revised filing and IMS status with the supplier and accountant.
- **Positive book tax under review** is the sum of positive book tax on exceptions. File-only amounts are excluded and reversals are shown separately per supplier. It is neither a claim amount nor the amount owed to the vendor.
- Select a supplier to inspect its exceptions. Download the exception CSV for follow-up. Treat the download as confidential. No portal action, hold, ledger posting or payment is made. Resolve exceptions through the existing approval process.
