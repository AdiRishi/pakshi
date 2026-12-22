import type { CartCheckout, Controls, Requirement } from "../dynamic.ts"

export const controls = {
  text: (field) => field.label,
  choice: (field) => field.label + " (" + field.options.join(", ") + ")",
} satisfies Controls

export function instruction(need: Requirement): string {
  switch (need.kind) {
    case "signIn":
      return "Sign in to continue"
    case "delivery":
      return "Choose delivery for " + need.items.join(", ")
  }
}

export async function review(checkout: CartCheckout, cartId: string) {
  const plan = await checkout.prepare({ cartId })
  switch (plan.status) {
    case "incomplete":
      return plan.requirements.map(instruction)
    case "blocked":
      return plan.reason
    case "ready":
      return plan.quote
  }
}
