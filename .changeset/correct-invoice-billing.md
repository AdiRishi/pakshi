---
"@pakshi/cli": patch
"pakshi": patch
---

Billing corrections keep the original supply date, place and tax on the uncredited items. A later return credits the corrected buyer. Credit notes that cover several tax calculations show the invoice number and calculation ID beside each item.

Update the SDK and Runtime together to read `calculation` on credit lines. The field is absent for invoices without a saved calculation.
