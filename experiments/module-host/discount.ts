import { WorkerEntrypoint } from "cloudflare:workers"
import type Pricing from "./quote.js"
import type { QuoteInput } from "./quote.js"

type Env = { PRICING: Service<Pricing>; PARTNERS: string[] }

export default class Abhyas extends WorkerEntrypoint<Env> {
  review(cartId: string) {
    return this.env.PRICING.quote(cartId)
  }

  discount({ customerId, quantity }: QuoteInput) {
    if (quantity < 10 || !this.env.PARTNERS.includes(customerId)) return null
    return { percentOff: 15, label: "Partner group rate" }
  }
}
