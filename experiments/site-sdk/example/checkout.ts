import type { Auth, SignedInUser } from "./auth.ts"

declare const identifier: unique symbol
type Id<Kind extends string> = string & { readonly [identifier]: Kind }
export type CustomerId = Id<"customer">
export type CheckoutId = Id<"checkout">
export type QuoteId = Id<"quote">
export type OrderId = Id<"order">
export type SubscriptionId = Id<"subscription">

type Contracts = {
  shipment: {
    input: unknown
    result: { orderId: OrderId }
  }
  personalAccess: {
    input: {
      /** Use await site.auth.requireUser() for the learner. */
      recipient: SignedInUser
    }
    result: { recipientId: CustomerId }
  }
  personalPlan: {
    input: {
      /** Use await site.auth.requireUser() for the subscriber. */
      subscriber: SignedInUser
    }
    result: { subscriberId: CustomerId; subscriptionId: SubscriptionId }
  }
}

export type Offers = Record<string, keyof Contracts>
type Fields<T> = { [K in keyof T]: T[K] } & {}
type Cases<C extends Offers, Phase extends "input" | "result"> = {
  [Name in keyof C]: Fields<{ offer: Name } & Contracts[C[Name]][Phase]>
}[keyof C]

export type Start<C extends Offers> = Cases<C, "input"> & {
  /** Keep this key for every retry of the same purchase. */
  idempotencyKey: string
  presentation?: "hosted" | "embedded"
}

export type CheckoutAction =
  | { type: "redirect"; url: string }
  | { type: "embedded"; provider: "stripe"; clientSecret: string }
  | {
      type: "embedded"
      provider: "razorpay"
      keyId: string
      orderId: string
      amount: number
      currency: string
    }

export type CheckoutResult =
  | { status: "ready"; checkoutId: CheckoutId; action: CheckoutAction }
  | { status: "pending" | "paid"; checkoutId: CheckoutId }
export type Paid<C extends Offers> = { checkoutId: CheckoutId } & Cases<
  C,
  "result"
>

export const rules = {
  shipment: {
    needs: ["orders", "payments"],
    customerField: null,
    mode: "once",
  },
  personalAccess: {
    needs: ["auth", "access", "payments"],
    customerField: "recipient",
    mode: "once",
  },
  personalPlan: {
    needs: ["auth", "subscriptions", "recurringBilling"],
    customerField: "subscriber",
    mode: "recurring",
  },
} as const satisfies {
  [Name in keyof Contracts]: {
    needs: readonly string[]
    customerField: Contracts[Name]["input"] extends object
      ? keyof Contracts[Name]["input"]
      : null
    mode: "once" | "recurring"
  }
}

type RequiredFeatures<C extends Offers> =
  (typeof rules)[C[keyof C]]["needs"][number]
type Features<C extends Offers> = { [Name in RequiredFeatures<C>]: true }
type Installed = Partial<Features<Offers>>

export function configure<const C extends Offers, const F extends Installed>(
  offers: C,
  features: F & Features<NoInfer<C>>,
) {
  return { offers, features }
}

export type Store<S extends { offers: Offers; features: Installed }> = {
  checkout: {
    start(input: Start<S["offers"]>): Promise<CheckoutResult>
  }
} & (S["features"] extends { auth: true }
  ? {
      auth: Auth
    }
  : unknown)
