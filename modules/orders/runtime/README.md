# Orders

This module keeps an order for each sale of physical goods. Payments tells it about a paid sale and about refunds, through [`Orders`](../service/src/index.ts). Staff pack, send and take back the goods in Studio. [Checkout](../../../docs/capabilities/checkout.mdx) describes what buyers and staff see.

It needs Payments, and gets the refund history that staff see from there. It knows no other module by name. The accepted terms of a sale name the module that counts the goods in `stockedBy`, and Orders finds that module with [`QuoteSource`](../../payments/service/README.md). It is `null` for an offer, whose goods nobody counts.

## What staff can do

Every change names the `revision` that the member reviewed. If the order has changed since, the answer is `conflict`. Repeating a change after a lost reply returns the first result.

| Action     | When staff can use it                                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| `pack`     | Staff packed the goods for a new order.                                                                                    |
| `collect`  | The buyer collected a packed order at the agreed location.                                                                 |
| `dispatch` | Staff sent a packed shipment. Include `tracking` if available.                                                             |
| `track`    | Staff have a new tracking reference for a dispatched shipment.                                                             |
| `deliver`  | A dispatched shipment arrived.                                                                                             |
| `cancel`   | The order is still placed or packed.                                                                                       |
| `return`   | Staff received goods after delivery or collection. Supply the newly returned `lines` with each `variantId` and `quantity`. |

A deployment token can read orders. It cannot change one, make a private link or restart a return to stock.

## Refunds

Payments sends the total refunded so far, with the number of its latest `change`. Orders ignores a message whose number is not higher than the last one, because the total can also fall when a bank sends a refund back. A full refund cancels an order that is placed or packed. After the goods have left, staff record a return separately. A partial refund changes no status.

## Goods that come back

A cancellation or a return saves the goods to restore and a `restock` job in the same batch as the change. The job is keyed by the order, and it can run again safely, because the other module takes each return once by its `idempotencyKey`. It tries every return of the order that is still waiting, even if one of them fails.

If the module that counts the goods is switched off, the goods wait. The hourly schedule `return-waiting-goods` starts those returns again, and any whose job was lost. If the queue gives up on a job, the order says `failed`. The schedule then leaves it alone until staff use the `restock` operation. Recording another return also starts it again, unless that module is switched off.

## Private links

`orders_private_links` holds the hash of one token for each order. A token lasts 24 hours, and a new one replaces it. Backups leave this table out, so old links stop working in a restored database.
