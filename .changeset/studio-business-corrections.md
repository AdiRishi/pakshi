---
"@pakshi/cli": patch
---

Staff can correct the company on an invoice from its page in Studio. For a personal purchase, they can bill a company instead. The form asks for the legal name, billing address and the registration numbers of the company's country. Shop invoices need `orders.edit` and Payments invoices need `payments.record`. Both ask for an authenticator code.

If the reply is lost, Studio repeats the same request and opens the invoice that was issued. When one credit note covers several invoices, each invoice shows only its own part as credited.
