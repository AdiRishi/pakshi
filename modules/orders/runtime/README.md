# Connect Orders to the Runtime

Import `makeOrders` from `@pakshi/orders-runtime`. Call `makeOrders({ db, restoreStock })` and run `initialize()` on each environment's D1 database. Omit `restoreStock` for a site without inventory.

## Fulfil a paid checkout

Call `fulfil` only after Payments verifies the charge. Supply the saved `checkoutId`, `paymentId`, `buyer`, `amount`, `currency`, and [accepted terms](../contract/src/orders.ts). Use the original order reference or quote ID. Never rebuild terms from the current catalogue.

Include every line in a mixed purchase. Mark each line as `physical` or `access`. Use a collection label or a shipping label and address. Supply money in minor units. The amount equals the subtotal less discounts, plus shipping and any exclusive tax, less gift card credit. Set `stockedBy` to the module that holds the goods in stock, or to `null` for an offer. Orders calls `restoreStock` only for goods with a stock count.

The Effect returns a stable order ID. Replaying the same purchase preserves all later staff changes. An inconsistent snapshot fails with `invalid`. A different purchase for the same checkout fails with `conflict`.

## Protect customer details

Derive `buyer` from a verified visitor or guest. Use the same opaque ID at checkout and on each read. Never accept this ID from site code or store a session credential as the buyer.

- Use `site.byCheckout({ checkoutId }, buyer)` to find the buyer's order after payment.
- Use `site.get({ orderId, token }, buyer)` to read an order. Omit `token` for an owner. Pass `null` for an anonymous link holder.
- Restrict `staff.issueLink({ orderId })` to authorised staff. Each token lasts 24 hours and replaces the previous token for that order. Keep tokens out of logs and shared caches.

Missing and unauthorised reads both return `null`.

## Process an order

Require staff permission before exposing any `staff` operation. Use `staff.list({ q, status, limit, cursor })` to search. The default page has 25 items. Pass `nextCursor` with the same filters for the next page.

Read `staff.get({ orderId })` before a change. Include that order's `revision` and `orderId` in `staff.update`. After a lost reply, retry the same change with the same revision. On `conflict`, reload the order.

| Action     | When staff can use it                                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| `pack`     | Staff packed the goods for a new order.                                                                                    |
| `collect`  | The buyer collected a packed order at the agreed location.                                                                 |
| `dispatch` | Staff sent a packed shipment. Include `tracking` if available.                                                             |
| `track`    | Staff have a new tracking reference for a dispatched shipment.                                                             |
| `deliver`  | A dispatched shipment arrived.                                                                                             |
| `cancel`   | The order is still placed or packed.                                                                                       |
| `return`   | Staff received goods after delivery or collection. Supply the newly returned `lines` with each `variantId` and `quantity`. |

## Reconcile refunds and stock

Issue refunds through Payments. Only verified refund evidence changes `refunded`. Pass the **cumulative** total to `onRefund`, with the number of its latest `change`. The total can fall when a bank returns a refund. Orders ignores a message whose number is not higher than the last one. Preserve the `missing` failure so Payments retries after fulfilment. The [trusted checkout](../../payments/runtime/README.md) restores gift card credit automatically on a full refund.

A full refund cancels a placed or packed order. After dispatch or collection, record physical returns separately. A partial refund leaves the fulfilment status unchanged.

If the site tracks inventory, apply each `restoreStock` request once per `idempotencyKey`. For Commerce, pass `reference` as `quoteId`, plus `lines`, `reason`, and `idempotencyKey` to `restock`. Orders never asks for goods whose `stockedBy` is `null`. A request made while the host has no `restoreStock` waits until it does. Return an Effect failure until the inventory change succeeds. Run `drain()` periodically to retry pending work. Staff can see `stockPending` in both the list and the order.

Back up `orders` and `orders_actions`. Exclude `orders_links` and invalidate old links after a restore. Follow the [host recovery procedure](../../../docs/operations/recovery.mdx#operator-procedure). Reconcile shipments, returns, and stock movements before resuming work. Replaying a payment can recreate a missing order but cannot reconstruct a handover.
