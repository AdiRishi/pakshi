# Reconcile payments after a D1 restore

For direct offers and Commerce quotes, use [the trusted checkout service](checkout.md). If you use the lower-level `makePayments` service, you own the fulfilment records and the replay of its callbacks.

A provider can still accept payment through a link opened before the restore. Keep checkout closed until you have reconciled those sessions, including purchases with no recorded charge.

## Before you admit traffic

1. Follow the [host recovery procedure](../../../docs/operations/recovery.mdx#operator-procedure). Pause writes, scheduled drains, queue consumers, and older releases. Keep incoming webhooks in durable storage outside the affected D1 database. Preserve their original bodies, headers, merchant identities, and receipt times.
2. Verify the environment's **original private R2 bucket** and its complete `payments/` history. An empty or rewound bucket can make a retry look like a new purchase. Stop if you cannot establish that the evidence is current. Keep the original merchant credentials, endpoint settings, and webhook secrets available through `provider` and `previousProviders`.
3. Restore compatible code and data in isolation. Advance the host recovery generation and invalidate stale sessions and sign-in links. Reconcile current permissions, grant revocations, and customer identities before serving protected resources.
4. Run `initialize()` on the restored database. Inventory the R2 objects under `payments/keys/`. Each value identifies a checkout. Read its private `payments/attempts/<checkoutId>` record. Compare the inventory with surviving D1 records, provider records, and webhooks. Investigate gaps before allowing new provider requests. Initialization creates tables and indexes. It does not scan R2.
5. For a direct offer, call `checkout.recover({ buyer, idempotencyKey })` with the application key, without the storage prefix `direct:`. For a cart, [check the accepted quote](#recover-an-accepted-cart) first. With `makePayments`, pass the full stored key to `recover`. Check the returned checkout ID. Keep browser actions private. A missing account, conflicting reference, or uncertain charge needs review. Never use a fresh purchase key to resolve uncertainty.
6. Process stored notices through `webhook` with the original merchant and unmodified message. If a signature has expired, request a fresh provider notice or reconcile directly with the provider. A browser return cannot establish payment.
7. Review unfinished D1 reservations before running `drain()`. It can open a reserved session or retry a refund with its original reference. Run it in controlled batches and compare the results with the provider and fulfilment records. An interrupted callback can replay. Deduplicate `fulfil` by checkout ID and `onRefund` by checkout ID and refund ID. Preserve revocations even if fulfilment retries later.
8. Reopen only when unresolved attempts can stay pending without a replacement charge and unverified grants remain disabled. Require fresh sign-in or the original verified guest credential before returning a checkout to a buyer. Resume the scheduled drains and webhook processing.

Keep recovery records, browser actions, and provider secrets out of logs and shared caches. The host owns isolation, recovery authorization, and the decision to resume traffic.

## Recover an accepted cart

Before opening a session or marking a zero balance paid, Checkout writes the accepted cart to `payments/carts/<key>`. The buyer, cart ID, and cart revision determine the key. The payment attempt stores that key and a digest of the snapshot. The snapshot includes the delivery address when supplied, verified customer references, the original quote, the hold deadline, and the gift card ID and code hash. Treat it as private customer data.

1. Read the original buyer and the quote ID from the payment attempt. Remove the `quote:` prefix from its purchase key.
2. Compare current customer identities, stock counts, gift balances, shipments, collections, returns, and revocations with the restored records. A checkout snapshot cannot establish what staff handed over or how much credit other purchases spent. Reconcile these facts before you replay a sale or refund.
3. Call `checkout.inspectCart({ buyer, quoteId })` inside the trusted Runtime. It reads D1 and R2 without contacting the merchant or changing the cart. Use the table below to resolve conflicts.
4. Call `checkout.recover({ buyer, quoteId })`. An open session needs its original holds before Checkout returns the payment action. A verified charge can remain paid with fulfilment pending. Run `checkout.drain()` to finish eligible sales and refunds. Retry after correcting a conflict. A failed job waits 30 seconds before its next attempt.
5. Check the order by checkout ID, access for the saved recipient, and the stock and gift movements for the quote. Deduplicate `checkout.paid` events by checkout ID.

| Inspection result          | What to check                                                                                                                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `null`                     | No attempt matches this buyer and quote. Verify the original key and environment.                                                                                                                             |
| `evidence`                 | Verify the R2 attempt, its cart reference and digest, and the merchant references. Older attempts without a cart reference need the intact D1 acceptance. A prepared quote alone cannot establish acceptance. |
| `customer`, `recipient`    | Reconcile the saved customer ID with the original verified account. A replacement account must not inherit the purchase.                                                                                      |
| `cart`, `quote`, `claim`   | A different cart revision, agreement, or purchase already exists. Check the original identifiers and terms before any repair.                                                                                 |
| `stock`, `giftCard`        | Verify the available physical units and the original card, currency, and unheld balance. Never create stock or issue another card to make a replay pass.                                                      |
| `movements`                | The movement history disagrees with the reservation. Reconcile the ledger before changing a balance.                                                                                                          |
| `fulfilment`               | Check the original product, physical variant, and fulfilment rule.                                                                                                                                            |
| `order`                    | Match the order to the verified payment, buyer, and delivery terms. For a cancellation or return, check which units staff already restored.                                                                   |
| `access`                   | Compare the recipient and complete set of recordings with the grants for this checkout. Keep revocations in place.                                                                                            |
| `available`                | Commerce can restore the missing acceptance and holds. The inspection reserves nothing.                                                                                                                       |
| `held`, `paid`, `released` | Commerce already has the reservation, settled sale, or release. Check payment and fulfilment separately.                                                                                                      |

An existing order or grant needs a verified payment before Checkout can match it. A matching replay keeps the order ID, packing or dispatch status, and prior access revocations. If you find a cart object without its matching payment attempt or purchase key, keep that cart closed and investigate the interrupted write.

A zero-due sale has no merchant session. Its one local reversal has a receipt under `payments/reversals/<checkoutId>`. The cash refund total remains zero with or without that reversal. Check the receipt and the gift movements. Checkout cannot reconstruct a zero-due sale or reversal that predates these R2 records. Reconcile those purchases against the latest store records.

## Rehearse locally

Run these commands at the workspace root.

```sh
pnpm exec turbo run compile --filter=@pakshi/payments-runtime
pnpm --filter @pakshi/payments-runtime exec vitest run tests/integration/recovery.test.ts tests/integration/cart-
```

The [payment rehearsal](tests/integration/recovery.test.ts) uses a fresh D1 database, the surviving R2 bucket, and a simulated merchant. The [cart rehearsal](tests/integration/cart-recovery.test.ts) restores a Miniflare D1 export that predates acceptance. The [fulfilment tests](tests/integration/cart-fulfilment.test.ts) cover conflicting orders and grants. The [refund tests](tests/integration/cart-refunds.test.ts) cover merchant refunds and gift-only reversals.
