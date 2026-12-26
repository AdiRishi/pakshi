import type { Attempt } from "../books/rows.ts";
import type { Charge, Checkout } from "../provider/index.ts";

export function chargeOf({ id, asked }: Attempt): Charge {
  if (asked && "method" in asked) return asked;
  throw new Error(`Nobody asked for ${id} as a charge.`);
}
export function checkoutOf({ id, asked, theirs }: Attempt): Checkout {
  if (asked && "lines" in asked) return { ...asked, reference: theirs };
  throw new Error(`Nobody asked for ${id} as a checkout.`);
}
