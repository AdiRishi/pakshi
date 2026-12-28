import { shares } from "@repo/invoices/rules";
import { hash } from "@repo/module/runtime";
import { checkKeys } from "@repo/payments";
import * as Effect from "effect/Effect";

import { priceCart, readCart } from "../cart/read.ts";
import { waysTo } from "../delivery/ways.ts";
import type { OrderRow } from "../orders/rows.ts";
import type { Destination } from "../rules/zones.ts";
import { taxFactsOf, taxNow } from "../tax/at-checkout.ts";
import { cashSettings, withCash } from "./cash.ts";
import { differencesIn } from "./differences.ts";

const hasKeys = (currency: string) =>
  checkKeys(currency).pipe(
    Effect.as(true),
    Effect.catchTag("Refusal", () => Effect.succeed(false)),
  );

export const quoteCart = Effect.fnUntraced(function* (owner: string, language: string) {
  const cart = yield* readCart(owner, language);
  const priced = yield* priceCart(cart);
  const { things, code, lines } = priced;
  const bought = things.map(({ variant, price, list, quantity, note, comesOn, waiting }, index) => [
    list,
    variant,
    note,
    price,
    quantity,
    comesOn,
    waiting,
    lines[index],
  ]);
  const terms = JSON.stringify([
    cart.order,
    cart.market.id,
    cart.currency,
    bought,
    code.promotionId,
    code.takes,
  ]);
  return { cart, terms, ...priced };
});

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
  const {
    cart,
    terms,
    things,
    code,
    lines,
    discount,
    total: worth,
  } = yield* quoteCart(owner, language);
  const { currency, market } = cart;
  const facts = yield* taxFactsOf(things.map(({ variant }) => variant));
  const goods = things.map(({ variant, price, quantity }, index) => ({
    isGoods: true,
    kind: facts.get(variant)?.kind ?? null,
    quantity,
    amount: price * quantity,
    value: lines[index] ?? 0,
  }));
  const tax = yield* taxNow(currency);
  const { ways, ...found } = yield* waysTo(to, { things, worth, currency }, language);
  const settings = yield* cashSettings(currency);
  const extra = (value: number) => ({
    isGoods: false,
    kind: null,
    quantity: 1,
    amount: value,
    value,
  });
  const taxed = ways.flatMap((way) => {
    const destination = way.collects ? null : to;
    const delivery = extra(way.price);
    const taxes = tax.of([...goods, delivery], destination);
    if (!taxes) return [];
    const cash = withCash(settings, worth, way);
    if (!cash) return [{ ...way, taxes, cash: null }];
    // Whole-unit rounding discounts the goods before tax. The fee follows the delivery rate.
    const off = shares(cash.odd, lines);
    const rounded = goods.map((line, i) => ({ ...line, value: line.value - (off[i] ?? 0) }));
    const fee = cash.fee ? [extra(cash.fee)] : [];
    const atDoor = tax.of([...rounded, delivery, ...fee], destination);
    return [
      {
        ...way,
        taxes,
        cash: atDoor && { ...cash, lines: rounded.map(({ value }) => value), taxes: atDoor },
      },
    ];
  });
  const deliveries = yield* Effect.forEach(
    taxed,
    Effect.fnUntraced(function* (way) {
      const total = worth + way.price;
      const shared = JSON.stringify([id, terms, way.id, way.collects, total]);
      const seen = yield* hash(shared, "online");
      const { cash } = way;
      const atDoor = cash && {
        ...cash,
        seen: yield* hash(shared, "cash", String(cash.fee), String(cash.total)),
      };
      return { ...way, total, seen, cash: atDoor };
    }),
  );
  return {
    owner,
    terms,
    currency,
    market,
    country: to.country,
    things,
    code,
    lines,
    discount,
    differences: differencesIn(cart),
    online: yield* hasKeys(currency),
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

type Way = Quote["deliveries"][number];

/** How the buyer pays: as they said if they can, and else in the way that there is. */
export const payByOf = ({ online }: Quote, { cash }: Way, chosen: string) =>
  cash && (chosen === "cash" || !online) ? "cash" : "online";
