import { defineSiteModule } from "pakshi";

type Currency = "EUR" | "MUR" | "ZAR" | "GBP" | "USD";

export interface MipsOptions {
  /** The currencies that mIPS has approved for this merchant. */
  readonly currencies: readonly [Currency, ...Currency[]];
  /** The unit in which this merchant's account reports an order's amount. Ask mIPS. */
  readonly orderAmountUnit: "major" | "minor";
  /** Turn it on once mIPS confirms that an order's link reopens the same payment form. */
  readonly useOrderLink?: boolean;
}

/** Takes payments with mIPS. Name it in `checkout({ providers: ["mips"] })`. */
export function mips({ currencies, orderAmountUnit, useOrderLink = false }: MipsOptions) {
  return defineSiteModule({
    id: "mips",
    runtime: "@pakshi/mips-runtime",
    options: { currencies: [...currencies], orderAmountUnit, useOrderLink },
    client: () => ({}),
  });
}
