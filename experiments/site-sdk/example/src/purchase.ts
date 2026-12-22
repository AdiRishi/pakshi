import type { Paid, Store } from "../checkout.ts"
import type { offers, store } from "./offers.ts"

type Site = Store<typeof store>

export async function buyGuide(site: Site, idempotencyKey: string) {
  return site.checkout.start({ offer: "printed-guide", idempotencyKey })
}

export async function buyCourse(site: Site, idempotencyKey: string) {
  return site.checkout.start({
    idempotencyKey,
    offer: "guided-course",
    recipient: await site.auth.requireUser(),
  })
}

export async function subscribe(site: Site, idempotencyKey: string) {
  return site.checkout.start({
    idempotencyKey,
    offer: "library-monthly",
    subscriber: await site.auth.requireUser(),
  })
}

export function fulfilmentReference(paid: Paid<typeof offers>) {
  switch (paid.offer) {
    case "printed-guide":
      return paid.orderId
    case "guided-course":
      return paid.recipientId
    case "library-monthly":
      return paid.subscriptionId
  }
}
