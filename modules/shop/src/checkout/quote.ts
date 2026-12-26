import * as Effect from "effect/Effect";

import { buyable, codeOf, readCart, type CartNow } from "../cart/read.ts";
import { waysTo } from "../delivery/ways.ts";
import type { OrderRow } from "../orders/rows.ts";
import { totalsOf } from "../rules/totals.ts";
import type { Destination } from "../rules/zones.ts";
import { shopOfSite } from "../site.ts";
import { taxFactsOf, taxNow } from "../tax/at-checkout.ts";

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
/**
 * Everything that can be bought of a cart, what it costs now with its tax, and how it can be delivered. Of
 * the place, the state and the postcode can still be empty. A way isn't offered if the shop collects tax
 * there and nobody has said how much. The page shows it, and the server works it out again when the buyer
 * goes on to pay.
 */
export const quoteFor = Effect.fnUntraced(function* (
  owner: string,
  { language, id }: Pick<OrderRow, "language" | "id">,
  to: Destination,
) {
  const { currency } = yield* shopOfSite;
  // Another order may have been started in another tab, and this one doesn't stand in its own way.
  const cart = { ...(yield* readCart(owner, language)), order: id };
  const things = buyable(cart);
  const code = yield* codeOf(cart, things);
  const { subtotal, discount, lines, total: worth } = totalsOf(things, code.takes);
  const facts = yield* taxFactsOf(things.map(({ variant }) => variant));
  const goods = things.map(({ variant, price, quantity }, index) => ({
    isGoods: true,
    kind: facts.get(variant)?.kind ?? null,
    quantity,
    amount: price * quantity,
    value: lines[index] ?? 0,
  }));
  const tax = yield* taxNow;
  const { ways, ...found } = yield* waysTo(to, { things, worth }, language);
  const deliveries = ways.flatMap((way) => {
    const { price } = way;
    const itself = { isGoods: false, kind: null, quantity: 1, amount: price, value: price };
    /** One for each line of the order, with the delivery as the last. */
    const taxes = tax.of([...goods, itself], way.collects ? null : to);
    return taxes ? [{ ...way, taxes }] : [];
  });
  return {
    currency,
    country: to.country,
    things,
    code,
    differences: differencesIn(cart),
    subtotal,
    discount,
    lines,
    deliveries,
    ...found,
    issuer: tax.issuer,
    hsCodes: things.map(({ variant }) => facts.get(variant)?.hsCode ?? null),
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
    things.map(({ variant, quantity, note, comesOn }, index) => [
      variant,
      note,
      quantity,
      comesOn,
      lines[index],
    ]),
    deliveries.map(({ id, price }) => [id, price]),
  ]);
