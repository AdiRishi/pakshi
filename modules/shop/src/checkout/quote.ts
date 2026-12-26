import { hash } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { buyable, codeOf, readCart } from "../cart/read.ts";
import { waysTo } from "../delivery/ways.ts";
import type { OrderRow } from "../orders/rows.ts";
import { totalsOf } from "../rules/totals.ts";
import type { Destination } from "../rules/zones.ts";
import { shopOfSite } from "../site.ts";
import { taxFactsOf, taxNow } from "../tax/at-checkout.ts";
import { differencesIn } from "./differences.ts";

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
  const { discount, lines, total: worth } = totalsOf(things, code.takes);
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
  const bought = things.map(({ variant, quantity, note }, index) =>
    [variant, note, quantity, lines[index]].join(" "),
  );
  const taxed = ways.flatMap((way) => {
    const { price } = way;
    const itself = { isGoods: false, kind: null, quantity: 1, amount: price, value: price };
    /** One for each line of the order, with the delivery as the last. */
    const taxes = tax.of([...goods, itself], way.collects ? null : to);
    return taxes ? [{ ...way, taxes }] : [];
  });
  const deliveries = yield* Effect.forEach(taxed, (way) => {
    const total = worth + way.price;
    // Two with the same mark are the same for the buyer: these things, brought or collected, and this total.
    return Effect.map(hash(...bought, way.id, String(way.collects), String(total)), (seen) => ({
      ...way,
      total,
      seen,
    }));
  });
  return {
    currency,
    country: to.country,
    things,
    code,
    lines,
    discount,
    differences: differencesIn(cart),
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
