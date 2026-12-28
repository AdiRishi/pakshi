import type { CartNow } from "../cart/read.ts";
import type { SayToBuyers } from "../texts/index.ts";

/** What isn't as the buyer left it in the cart. */
type Difference =
  | { readonly is: "gone"; readonly title: string }
  | { readonly is: "sold_out"; readonly title: string }
  | { readonly is: "fewer"; readonly title: string; readonly count: number }
  | {
      readonly is: "price";
      readonly title: string;
      readonly from: number;
      readonly seenCurrency: string;
      readonly to: number;
    };

export const differencesIn = ({ lines, currency }: CartNow) =>
  lines.flatMap(
    ({ offered, title, quantity, given, seenPrice, seenCurrency }): readonly Difference[] => {
      if (!offered) return [{ is: "gone", title }];
      if (given === 0) return [{ is: "sold_out", title }];
      return [
        ...(given < quantity ? [{ is: "fewer", title, count: given } as const] : []),
        ...(offered.price === seenPrice && seenCurrency === currency
          ? []
          : [{ is: "price", title, from: seenPrice, seenCurrency, to: offered.price } as const]),
      ];
    },
  );

/** Says it to the buyer. */
export const tellDifference = (difference: Difference, say: SayToBuyers, currency: string) => {
  switch (difference.is) {
    case "gone":
      return say("gone", { thing: difference.title });
    case "sold_out":
      return say("soldOut", { thing: difference.title });
    case "fewer":
      return say("fewer", { thing: difference.title, count: difference.count });
    case "price":
      return say("price", {
        thing: difference.title,
        from: { minorUnits: difference.from, currency: difference.seenCurrency },
        to: { minorUnits: difference.to, currency },
      });
  }
};
