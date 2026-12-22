import { configure, type OrderId, type Paid, type Store } from "../checkout.ts"
import type { offers, store } from "./offers.ts"

declare const site: Store<typeof store>
declare const event: Paid<typeof offers>
declare function readOrder(order: OrderId): void

const shop = configure(
  { "printed-guide": "shipment" },
  { orders: true, payments: true },
)
declare const guest: Store<typeof shop>
declare const idempotencyKey: string
// @ts-expect-error An offer alone cannot distinguish a new purchase from a retry.
await guest.checkout.start({ offer: "printed-guide" })
const started = await guest.checkout.start({
  idempotencyKey,
  offer: "printed-guide",
})
// @ts-expect-error The shipping-only site has no identity module.
guest.auth
// @ts-expect-error A checkout reference cannot identify an order.
readOrder(started.checkoutId)
// @ts-expect-error Pending and paid sessions have no payment action.
started.action
if (started.status === "ready" && started.action.type === "embedded") {
  // @ts-expect-error Embedded checkout does not return a redirect URL.
  started.action.url
  if (started.action.provider === "stripe") {
    started.action.clientSecret
    // @ts-expect-error The Razorpay order reference is provider-specific.
    started.action.orderId
  } else {
    started.action.orderId
  }
}
// @ts-expect-error A personal purchase requires the signed-in user.
await site.checkout.start({ idempotencyKey, offer: "guided-course" })
await site.checkout.start({
  idempotencyKey,
  offer: "guided-course",
  // @ts-expect-error A user-provided string is not a signed-in user.
  recipient: "priya",
})
// @ts-expect-error There is no universal customer on a paid event.
event.recipientId
if (event.offer === "printed-guide") {
  readOrder(event.orderId)
  // @ts-expect-error A guest checkout need not have an access recipient.
  event.recipientId
}
if (event.offer === "library-monthly") {
  await site.checkout.start({
    idempotencyKey,
    offer: "guided-course",
    // @ts-expect-error A billing customer ID cannot stand in for the logged-in user.
    recipient: { id: event.subscriberId },
  })
  // @ts-expect-error A subscription is not an order.
  readOrder(event.subscriptionId)
}

const optionalLogin = configure(shop.offers, {
  orders: true,
  payments: true,
  auth: true,
})
declare const withLogin: Store<typeof optionalLogin>
await withLogin.auth.requireUser()
await withLogin.checkout.start({ idempotencyKey, offer: "printed-guide" })
