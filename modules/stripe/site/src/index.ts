import { defineSiteModule } from "pakshi";

export interface StripeOptions {
  /** The currencies that this Stripe account takes, such as "GBP". */
  readonly currencies: readonly [string, ...string[]];
  /** Sends the buyer to Stripe's page, or shows its form on the site. Defaults to "hosted". */
  readonly presentations?: readonly ("hosted" | "embedded")[];
  /** Turn it off for an account that cannot refund through the API. */
  readonly refunds?: boolean;
}

/** Takes payments with Stripe. Name it in `checkout({ providers: ["stripe"] })`. */
export function stripe({ currencies, presentations = ["hosted"], refunds = true }: StripeOptions) {
  return defineSiteModule({
    id: "stripe",
    runtime: "@pakshi/stripe-runtime",
    options: { currencies: [...currencies], presentations: [...presentations], refunds },
    client: () => ({}),
  });
}
