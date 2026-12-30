---
"@pakshi/cli": patch
"pakshi": patch
---

Invoices and credit notes can show the authority's registration number without a QR code. If your site uses `invoices.get`, check `registration?.code` before rendering a QR code.
