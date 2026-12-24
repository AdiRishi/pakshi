import { defineSiteModule } from "pakshi";

export interface RazorpayOptions {
  /** The currencies that this Razorpay account takes, such as "INR". */
  readonly currencies: readonly [string, ...string[]];
  /** Sends the buyer to Razorpay's page, or opens its form over the site. Defaults to "hosted". */
  readonly presentations?: readonly ("hosted" | "embedded")[];
  /** Turn it off for an account that cannot refund through the API. */
  readonly refunds?: boolean;
}

/** Takes payments with Razorpay. Name it in `checkout({ providers: ["razorpay"] })`. */
export function razorpay({
  currencies,
  presentations = ["hosted"],
  refunds = true,
}: RazorpayOptions) {
  return defineSiteModule({
    id: "razorpay",
    runtime: "@pakshi/razorpay-runtime",
    options: { currencies: [...currencies], presentations: [...presentations], refunds },
    client: () => ({}),
  });
}
