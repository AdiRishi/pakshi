---
"@pakshi/cli": patch
"pakshi": patch
---

Custom Shop checkouts can ask for a company's billing fields with `checkout.open({ billingCountry })` and pass `billing` and a separate parcel `recipient` to `checkout.place`. The invoice keeps the company details through pickup, delivery corrections, exchanges and late cash collection. Personal purchases need no extra fields.

Update the SDK and Runtime together. This alpha requires fresh Shop order data.
