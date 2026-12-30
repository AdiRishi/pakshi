---
"@pakshi/cli": patch
"pakshi": patch
---

Invoices can bill a business at its own address and show its tax and registration numbers with the buyer's labels. Individual buyers still need no business details. Shop invoices show the accepted tax calculation ID and keep the rates used for each line.

Update the SDK and Runtime together. When reading an invoice, check `buyer.kind` before reading a business buyer's `taxNumber` and `otherNumbers`. Each number includes its name. The new alpha format requires fresh invoice data and archives.
