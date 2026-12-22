import type { FormField } from "./field-values.d.ts"
import type { CheckoutId, QuoteId, rules } from "./checkout.ts"

type Role = NonNullable<(typeof rules)[keyof typeof rules]["customerField"]>
export type Requirement =
  | { kind: "signIn"; roles: readonly Role[] }
  | { kind: "delivery"; items: readonly string[] }

export type Plan =
  | { status: "incomplete"; requirements: readonly Requirement[] }
  | { status: "blocked"; reason: "unsupportedCombination" | "unavailable" }
  | { status: "ready"; quote: { id: QuoteId; dueNow: number; monthly: number } }

export type CartCheckout = {
  prepare(input: { cartId: string }): Promise<Plan>
  start(input: {
    quote: QuoteId
  }): Promise<
    { status: "started"; checkoutId: CheckoutId } | { status: "review" }
  >
}

export type Controls = {
  [F in FormField as F["kind"]]: (field: F) => string
}
