# Payments

This module sells the site's offers, and quotes that another module priced. It verifies each payment with the provider, delivers the sale and applies refunds. [Checkout](../../../docs/capabilities/checkout.mdx) and [Payments](../../../docs/capabilities/payments.mdx) describe what it does for a site.

It knows no other module by name. It finds a [provider or a source of quotes](../service/README.md) by the name that a checkout saved. Access, Subscriptions and Orders deliver what was sold, through their own service packages.

## Offers and roles

Every checkout sells a [quote](../quotes/src/index.ts) and saves its own copy. Delivery, refunds and staff pages read that copy. An offer becomes a quote with one line and holds no stock.

| Offer fulfilment                                  | Required role | Result                                                                                 |
| ------------------------------------------------- | ------------- | -------------------------------------------------------------------------------------- |
| `{ kind: "access", resource }`                    | `recipient`   | The listener receives that recording.                                                  |
| `{ kind: "pass", plan, periodMonths, resources }` | `subscriber`  | The subscriber receives the saved resources for a period of whole UTC calendar months. |
| `{ kind: "order", collection }`                   | None          | A guest can collect one item at the saved location.                                    |

A manual renewal passes the first checkout ID as `agreementId` with a fresh purchase key. Each period can have one open or paid checkout. The period starts at the end of the last eligible paid period. Retrying a key preserves its original dates.

## Jobs

| Job             | When                                                              | What it does                                                                                                |
| --------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `check`         | When a checkout opens, and at each planned time.                  | Asks the provider about an open checkout, or closes it. Looks for late payments. Each run plans the next.   |
| `deliver`       | With every payment and every change to a refund.                  | Compares what the buyer paid and got back with what the other modules know. Then it brings them up to date. |
| `check-refunds` | While the provider has not settled a refund.                      | Sends or follows up the refund, and plans the next run.                                                     |
| `read-notice`   | For each genuine message from a provider, and with every payment. | Reads the payment again, or its refunds and disputes.                                                       |
| `resume`        | Every hour, and when stock is added.                              | Starts the sales that wait for a module or for goods again, and any whose job was lost.                     |

`deliver` is safe to repeat. The row that records a delivery can be inserted once, and the event for the site goes in the same batch. If the queue gives up on it, staff see that on the payment and its order, and the `deliver` staff operation runs it again.

A checkout has one lease, so that only one request opens or reads its session at a time.

## Refunds

- Staff pass the reviewed `balance.nextKey` as the `idempotencyKey`, and reuse it after a lost reply. A null key means the purchase cannot take a new refund yet or has been refunded in full.
- A partial refund changes no access, stock or gift credit. A full refund revokes only this purchase's grants, restores its gift credit, and cancels an order that has not left.
- For a sale that gift credit covered, refund zero to reverse it once without asking a provider.
- Each change of the refunded total has a number. Orders ignores a message with an older one.

D1 holds the only copy of each checkout. After a database restore, follow the [recovery procedure](../../../docs/operations/recovery.mdx#reconcile-payments-with-the-provider) before you admit traffic.

## Local checks

```sh
pnpm exec turbo run compile --filter=@pakshi/payments-runtime
pnpm --filter @pakshi/payments-runtime test
```
