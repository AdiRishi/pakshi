import type { WireMoney } from "@repo/definition/wire";
import * as Effect from "effect/Effect";

import { shopOfSite } from "../site.ts";

/** A variant with the prices that staff wrote into its product. */
interface Written {
  readonly id: string;
  readonly price: WireMoney;
  readonly was: WireMoney | null;
}

/** What one piece costs, in the smallest unit. */
export interface Price {
  readonly price: number;
  /** The price before a sale. */
  readonly was: number | null;
}

/**
 * What these variants cost now, by their ID. Every price that a buyer sees or pays comes from here: in a
 * list of products, in the cart and at the checkout. One without a price can't be bought.
 */
export const pricesNow = Effect.fnUntraced(function* (variants: readonly Written[]) {
  const { currency } = yield* shopOfSite;
  const prices = new Map(
    variants.map(({ id, price, was }): readonly [string, Price] => [
      id,
      { price: price.$money[0], was: was && was.$money[0] },
    ]),
  );
  return { currency, prices };
});
