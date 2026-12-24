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
"@pakshi/runtime": minor
"pakshi": minor
"@pakshi/cli": minor
---

An offer and a basket now go through the same quote, payment, tax, fulfilment and refund code. Each offer needs a `taxClass`, and `checkout({ offers, tax })` sets the rates. A site gets tables only for the modules it enables. If an offer needs a missing module, the build names the offer, the module and its package.

`checkout.paid` handlers receive `items` in place of `offer`. Each item is `{ offer, quantity }` for an offer or `{ variantId, quantity }` for a product. One line can hold only one of each recording.

Each sale is announced once, by the live release, under one job ID. A sale that was refunded first is never announced. `Site.event` takes a key for this, and `Jobs.save` takes an optional one. A key belongs to one job of one module. Work that follow-up work adds with `Invocation.after` now runs, and adding work too late throws.

On a Commerce quote, read `taxMode` and `taxRevision` in place of `taxRule`. Hosts import `makeCheckout` from `@pakshi/payments-runtime` and pass in the modules they enable.

A refund that Stripe has no record of after 24 hours no longer stays pending. Studio marks any refund without a provider ID as not confirmed and asks staff to check the provider's dashboard before they send another.

A buyer who pays twice for the same month of a pass no longer gets it twice. The second payment stays paid and undelivered, so staff can refund it. Goods held or returned while Commerce is switched off go back into stock when it returns. `StaffPayment` includes `tax` and `taxMode`.
