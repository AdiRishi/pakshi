---
"@pakshi/payments": minor
"@pakshi/payments-runtime": minor
"@pakshi/commerce": minor
"@pakshi/commerce-runtime": minor
"@pakshi/orders": minor
"@pakshi/orders-runtime": minor
"@pakshi/access-service": minor
"@pakshi/access-runtime": minor
"@pakshi/subscriptions-runtime": minor
"@pakshi/staff": minor
"@pakshi/provider-stripe": patch
"pakshi": minor
"@pakshi/cli": minor
---

An offer and a basket now go through the same quote, payment, tax, fulfilment and refund code. Each offer needs a `taxClass`, and `checkout({ offers, tax })` sets the rates. A site gets tables only for the modules it enables. If an offer needs a missing module, the build names both.

`checkout.paid` handlers receive `items`, a list of offer keys and variant IDs with quantities, in place of `offer`. One line can hold only one of each recording.

On a Commerce quote, read `taxMode` and `taxRevision` in place of `taxRule`. Hosts import `makeCheckout` from `@pakshi/payments-runtime` and pass in the modules they enable.

Staff can ask again for a refund that Stripe never received.
