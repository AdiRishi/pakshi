---
"@pakshi/module": patch
"pakshi": patch
"@pakshi/cli": patch
---

Connect an invoicing authority with `defineInvoiceProvider` from `@pakshi/module`. Install it as `payments.invoiceProvider` to register invoices and credit notes before buyers receive them. Pakshi looks up an unanswered submission before sending the document again.

Once a release enables registration, later releases must keep an invoice provider. Resolve outstanding submissions with the original provider before switching. If the connection fails, Pakshi holds the affected copies until the authority accepts them.
