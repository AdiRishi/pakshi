# Wire checkout into a trusted Runtime

Import `makeCheckout` from `@pakshi/payments-runtime`. Its operations return Effects. Keep this service and all credentials inside the Runtime.

## Open one environment

1. Supply the environment's D1 database as `db`. Supply the current `provider` and retain earlier merchant accounts in `previousProviders`.
2. Set `returnOrigin` to the site's trusted absolute return URL. The default `presentation` is `"hosted"`.
3. Supply the site's `offers` and the `tax` rule they name a class from.
4. Supply only the modules this site enabled. `access`, `subscriptions` and `orders` deliver what was sold. `sources` holds the modules that price sales of their own, such as `{ commerce }`. A paid sale that needs a missing module waits until the host supplies it. An unpaid quote keeps its holds while its source is missing.
5. To deliver `checkout.paid`, supply `enqueuePaid(event: CheckoutPaid)`. Return an Effect that succeeds once the host has durably accepted the event. In the same batch, run `withdrawPaidEvent` with `event.checkoutId`, so that a failure between the two can't announce the sale twice. `event.items` holds `{ offer, quantity }` for an offer and `{ variantId, quantity }` for a quoted product. `event.resources` lists what `event.recipientId` can now open. A guest order can have a null recipient. Run site handlers in the Site Worker.
6. Run `initialize()` on each module and on the checkout before admitting requests. Each one creates only its own tables.

## Start a purchase

Derive `buyer` from a verified guest or signed-in identity on each request. Keep it stable across retries. Resolve each verified account to a customer ID through Customers.

Every checkout sells a [quote](../quotes/src/index.ts), and the checkout saves its own copy. Fulfilment, refunds and staff pages read that copy.

### Sell an offer

Call `start({ buyer, offer, idempotencyKey, ...roles })`. It prices the offer as a quote with one line. An offer has no stock, so it holds nothing.

| Offer fulfilment                                  | Required role  | Result                                                                                 |
| ------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------- |
| `{ kind: "access", resource }`                    | `recipientId`  | The listener receives that recording.                                                  |
| `{ kind: "pass", plan, periodMonths, resources }` | `subscriberId` | The subscriber receives the saved resources for a period of whole UTC calendar months. |
| `{ kind: "order", collection }`                   | None           | A guest can collect one item at the saved location.                                    |

For a manual renewal, pass the first checkout ID as `agreementId` and use a fresh purchase key. Each renewal requires a separate payment, and each period can have one open or paid checkout. The period starts at the end of the last eligible paid period. The first period starts when the buyer opens checkout. Retrying a key preserves its original dates.

Use `paidThrough` from Subscriptions to show the last prepaid expiry. It is null if the pass has no current or scheduled period. Stopping renewals prevents new checkouts. A verified payment for a checkout opened before that decision still grants its period. Cancelling access immediately prevents any later grant on that agreement.

### Sell a quote from another module

Call `confirm({ source, buyer, quoteId, customerId, recipientId })`, where `source` is a key of `sources`. Pass the identities that the source priced the quote for, and omit absent ones. The source holds the goods and Payments saves the checkout in one batch. A zero balance still needs confirmation. It opens no merchant session.

[Commerce](../../commerce/runtime/README.md) is the only source today. A new one implements the [`QuoteSource`](src/sources.ts) interface.

## Reconcile payments and refunds

- Pass verified buyer identity to `status({ buyer, checkoutId })`. Only expose the action on a `ready` result to that buyer. Keep a pending purchase on its original key.
- To look up an attempt without creating one, call `recover({ buyer, idempotencyKey })` for an offer or `recover({ source, buyer, quoteId })` for a quote.
- Each checkout has 35 minutes to be paid. Call `cancel({ buyer, idempotencyKey })` or `cancel({ source, buyer, quoteId })` when the buyer wants to change the basket first. The result can still be `paid` or `pending`. Keep the basket locked until it is `expired`.
- After a restore, call `reconcile({ checkoutId })` for each checkout ID in the provider's dashboard. A `missing` checkout cannot be rebuilt.
- Give `webhook` the merchant, provider, original request body, and headers. When it returns true, run `deliver()` to fulfil purchases, apply refunds, restore stock, and hand events to the host. Schedule `drain()`, which first asks the merchants about open checkouts and closes the ones that ran out of time. A failed handoff leaves the purchase usable.
- Restrict `staff.list({ q, status, cursor, limit })`, `staff.get({ checkoutId })` and `refund` to authorised staff. These reads use saved payment and refund evidence. They never contact the provider. Filter by `refunding` for unresolved refunds, including those waiting for fulfilment.
- Pass the reviewed `balance.nextKey` as the `idempotencyKey` in `refund({ checkoutId, idempotencyKey, amount })`. Reuse it after a lost reply. A null key means the purchase cannot take a new refund yet or has already been refunded in full. Both `amount` and `balance.refunded` cover the provider charge. For a zero-due sale, use zero to reverse it once without a provider request. Check `balance.full` to distinguish this reversal from an unrefunded purchase.

A partial refund preserves the grants and leaves the gift card balance unchanged. A full refund revokes only this purchase's grants, restores its gift credit, and cancels a placed or packed order. After collection or dispatch, record physical returns separately through Orders.

D1 holds the only copy of each checkout. After a database restore, follow the [recovery procedure](../../../docs/operations/recovery.mdx#reconcile-payments-with-the-provider) before you admit traffic. A provider can still accept payment through a link opened before the restore.

## Local checks

Run the tests at the workspace root.

```sh
pnpm exec turbo run compile --filter=@pakshi/payments-runtime
pnpm --filter @pakshi/payments-runtime test
```
