---
"@pakshi/cli": patch
"pakshi": patch
---

Custom Shop checkouts can ask for a company's billing fields with `checkout.open({ billingCountry })` and pass `billing` and a separate parcel `recipient` to `checkout.place`. The invoice keeps the company details through pickup, delivery corrections, exchanges and late cash collection. Shop and direct payments accept the same `BusinessBilling` value with a name, address and optional registrations. Personal purchases need no extra fields.

Customer data copies include business billing details and the delivery recipient for orders and unfinished checkouts. Erasing a customer clears those details from Shop and preserves issued invoices and credit notes.

Update the SDK and Runtime together. This alpha requires fresh Shop order data.
