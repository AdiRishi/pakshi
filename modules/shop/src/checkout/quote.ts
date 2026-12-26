import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { buyable, codeOf, readCart, type CartNow } from "../cart/read.ts";
import type { OrderRow } from "../orders/rows.ts";
import { totalsOf } from "../rules/totals.ts";
import { shopOfSite } from "../site.ts";
import { goesTo, inLanguage, listDeliveries } from "./deliveries.ts";

/** What isn't as the buyer left it in the cart. */
export type Difference =
  | { readonly is: "gone"; readonly title: string }
  | { readonly is: "sold_out"; readonly title: string }
  | { readonly is: "fewer"; readonly title: string; readonly count: number }
  | { readonly is: "price"; readonly title: string; readonly from: number; readonly to: number };

const differencesIn = ({ lines }: CartNow) =>
  lines.flatMap(({ offered, title, quantity, given, seenPrice }): readonly Difference[] => {
    if (!offered) return [{ is: "gone", title }];
    if (given === 0) return [{ is: "sold_out", title }];
    return [
      ...(given < quantity ? [{ is: "fewer", title, count: given } as const] : []),
      ...(offered.price === seenPrice
        ? []
        : [{ is: "price", title, from: seenPrice, to: offered.price } as const]),
    ];
  });

/**
 * Everything that can be bought of a cart, what it costs now, and how it can be delivered to a
 * country. The page shows it, and the server works it out again when the buyer goes on to pay.
 */
export const quoteFor = Effect.fnUntraced(function* (
  owner: string,
  { language, id }: Pick<OrderRow, "language" | "id">,
  country: string,
) {
  const { currency } = yield* shopOfSite;
  const [first] = (yield* Call).release.definition.languages;
  // Another order may have been started in another tab, and this one doesn't stand in its own way.
  const cart = { ...(yield* readCart(owner, language)), order: id };
  const things = buyable(cart);
  const code = yield* codeOf(cart, things);
  const ways = (yield* listDeliveries(currency)).filter((way) => goesTo(way, country));
  return {
    currency,
    country,
    things,
    code,
    differences: differencesIn(cart),
    ...totalsOf(things, code.takes, null),
    deliveries: ways.map((way) => ({
      id: way.id,
      name: inLanguage(way.name, language, first),
      help: inLanguage(way.help, language, first),
      collects: way.collects,
      price: totalsOf(things, code.takes, { price: way.price, freeFrom: way.free_from }).delivery,
    })),
  };
});
export type Quote = Effect.Success<ReturnType<typeof quoteFor>>;

/**
 * How the order goes to the buyer: as they said, or else with the cheapest way that brings it. So the
 * page has the whole price from the start. `undefined` if nothing goes there.
 */
export const deliveryOf = ({ deliveries }: Quote, chosen: string) =>
  deliveries.find(({ id }) => id === chosen) ??
  deliveries.find(({ collects }) => !collects) ??
  deliveries[0];

export const totalWith = ({ subtotal, discount }: Quote, { price }: Quote["deliveries"][number]) =>
  subtotal - discount + price;

/** Two quotes with the same text are the same for the buyer. */
export const textOf = ({ things, lines, deliveries }: Quote) =>
  JSON.stringify([
    things.map(({ variant, quantity, note }, index) => [variant, note, quantity, lines[index]]),
    deliveries.map(({ id, price }) => [id, price]),
  ]);
