# Wire checkout into a trusted Runtime

Import `makeCheckout` from `@pakshi/payments-runtime/checkout`. Its operations return Effects. Keep this service and all credentials inside the Runtime.

## Open one environment

1. Supply the environment's D1 database as `db` and its private R2 bucket as `attempts`. Supply the current `provider` and retain earlier merchant accounts in `previousProviders`.
2. Set `returnOrigin` to the site's trusted absolute return URL. The default `presentation` is `"hosted"`.
3. Supply a record of `CheckoutOffer` values as `offers`. Each entry has a title, an amount in minor units, a currency, and a fulfilment rule. Use an empty record for a cart-only shop.
4. To deliver `checkout.paid`, supply `enqueuePaid(event: CheckoutPaid)`. Return an Effect that succeeds once the host has durably accepted the event. Deduplicate by `event.checkoutId`. Use `event.recipientId` for the listener. A guest order can have a null recipient. Run site handlers in the Site Worker.
5. Run `initialize()` before admitting requests. Before upgrading, pause earlier Runtime writers and back up the database. Initialization upgrades the single-resource purchase table and the positive-only order and refund tables in separate D1 batches. Each rebuild checks the known schema and stops on dependent delete actions.

## Start a purchase

Derive `buyer` from a verified guest or signed-in identity on each request. Keep it stable across retries. Resolve each verified account with `checkout.customers.resolve(userId)`. Use the resulting customer ID for the role it fills.

Call `checkout.start({ buyer, offer, idempotencyKey, ...roles })` with the offer key and the original purchase key. A caller can also request a supported `presentation`.

| Offer fulfilment                                  | Required role  | Result                                                                                 |
| ------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------- |
| `{ kind: "access", resource }`                    | `recipientId`  | The listener receives that recording.                                                  |
| `{ kind: "pass", plan, periodMonths, resources }` | `subscriberId` | The subscriber receives the saved resources for a period of whole UTC calendar months. |
| `{ kind: "order", collection }`                   | None           | A guest can collect one item at the saved location.                                    |

For a manual renewal, pass the first checkout ID as `agreementId` and use a fresh purchase key. Each renewal requires a separate payment. The period starts at the end of the last eligible paid period. The first period starts when the buyer opens checkout. Retrying a key preserves its original dates.

Use `paidThrough` to show the last prepaid expiry. It is null if the pass has no current or scheduled period. Stopping renewals prevents new checkouts. A verified payment for a checkout opened before that decision still grants its period. Cancelling access immediately prevents any later grant on that agreement.

For a cart, use [Commerce](../../commerce/runtime/README.md) through `checkout.commerce.site`. Pass the same verified identities to `prepare` and `checkout.confirm({ buyer, quoteId, customerId, recipientId })`. Omit absent identities. A new confirmation reserves the checkout, goods, and gift credit together. A zero balance still needs confirmation. It opens no merchant session.

If the private R2 write fails, the checkout stays pending with its D1 holds. Retry the same quote or let `drain()` retry it. This rule also applies when gift credit covers the full balance.

## Reconcile payments and refunds

- Pass verified buyer identity to `status({ buyer, checkoutId })`. Only expose the action on a `ready` result to that buyer. Keep a pending purchase on its original key.
- To look up an attempt without creating one, call `recover({ buyer, idempotencyKey })` for a direct offer or `recover({ buyer, quoteId })` for a cart. Use the original application key. The lower-level [recovery procedure](README.md) uses the stored key, prefixed with `direct:` or `quote:`.
- After a restore, use [`inspectCart({ buyer, quoteId })`](README.md#recover-an-accepted-cart) to diagnose a missing agreement or a reservation conflict. Keep this operation private to authorised operators.
- Give `webhook` the merchant, provider, original request body, and headers. Schedule `drain()` to reconcile payments, fulfil purchases, apply refunds, restore stock, and retry event handoffs. A failed handoff leaves the purchase usable. Review unmatched payments after a restore before reopening checkout.
- Use `checkout.orders.site.byCheckout({ checkoutId }, buyer)` for the [order](../../orders/runtime/README.md). Check access with `checkout.access.read.has(userId, resource)`. Use `checkout.subscriptions.list(userId)` for membership periods.
- Restrict `staff.list({ q, status, cursor, limit })`, `staff.get({ checkoutId })` and `refund` to authorised staff. These reads use saved payment and refund evidence. They never contact the provider. Filter by `refunding` for unresolved refunds, including those waiting for fulfilment.
- Pass the reviewed `balance.nextKey` as the `idempotencyKey` in `refund({ checkoutId, idempotencyKey, amount })`. Reuse it after a lost reply. A null key means the purchase cannot take a new refund yet or has already been refunded in full. Both `amount` and `balance.refunded` cover the provider charge. For a zero-due sale, use zero to reverse it once without a provider request. Check `balance.full` to distinguish this reversal from an unrefunded purchase.

A partial refund preserves the grants and leaves the gift card balance unchanged. A full refund revokes only this purchase's grants, restores its gift credit, and cancels a placed or packed order. After collection or dispatch, record physical returns separately through Orders.
