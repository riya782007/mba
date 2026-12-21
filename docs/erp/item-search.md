# Finding items in a large catalog

In **ERP → Items**, enter part of a style code or name, or a complete SKU or barcode. Use **Next styles** and **Previous styles** to browse matching pages of 50. Select a style to see its variants. Clearing the search returns to the first page. A later query replaces a slower earlier response.

In a document item picker, an exact barcode takes priority over an exact SKU. When neither matches, the picker shows up to 20 active items by SKU prefix or part of the style name. Percent signs and underscores are literal. No data migration is required.

The database integration fixture uses 5,001 styles with ten sizes each and a second tenant. It verifies the last style, exact scans, mixed Hindi and English names, literal characters, page boundaries and tenant isolation. It measures the local test environment only.
