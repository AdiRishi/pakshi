---
"@pakshi/cli": patch
---

The Payments staff API can correct company details on an invoice without changing the payer, place of supply or tax. Future subscription payments use the corrected billing details. Retrying a correction keeps each payment's documents and receipt together.

Staff need `payments.record` and an authenticator code to issue a correction. Staff with `payments.read` can still review the buyer. Studio's personal correction form is available only for individual invoices.
