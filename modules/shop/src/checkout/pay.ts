import { refuseIf } from "@repo/data";
import { sell } from "@repo/payments/runtime";
import { Database, Refusal } from "@repo/runtime";
import { wordsOf } from "@repo/search/words";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { writeOptions } from "../cart/read.ts";
import { keepStock, thingsOf } from "../catalogue/stock.ts";
import { AddressText, type Address, type OrderRow } from "../orders/rows.ts";
import { taxIn } from "../rules/totals.ts";
import { shopOfSite, writingIn } from "../site.ts";
import type { Quote } from "./quote.ts";
import { checkoutPath } from "./start.ts";
import { checkoutWords } from "./words.ts";

/** What the buyer typed, once nothing is missing. */
export interface Answers {
  readonly email: string;
  readonly name: string;
  readonly phone: string | null;
  /** `null` if they collect the order. */
  readonly address: Address | null;
  readonly delivery: Quote["deliveries"][number];
}

const writeAddress = Schema.encodeSync(AddressText);

/** Gives the order a number, which it keeps. */
const numberOf = Effect.fnUntraced(function* (order: OrderRow) {
  if (order.number !== null) return order.number;
  const { sql } = yield* Database;
  const [row] = yield* sql<{ number: number }>`UPDATE shop_orders SET number = coalesce(number,
      (SELECT coalesce(max(number), 1000) + 1 FROM shop_orders))
    WHERE id = ${order.id} RETURNING number`;
  return row?.number ?? (yield* Effect.die(new Error("D1 didn't return the number.")));
});

/** What a buyer would call one thing of the order, such as "Moor jumper, S × 2". */
export const nameOfThing = ({
  title,
  options,
  quantity,
}: Pick<Quote["things"][number], "title" | "options" | "quantity">) =>
  `${[title, ...Object.values(options)].join(", ")}${quantity > 1 ? ` × ${quantity}` : ""}`;

/**
 * Goes on to the payment, with one amount and every line of the order. The order is saved in the
 * same batch as its price, after the page of an earlier price has closed.
 */
export const goToPay = Effect.fn("shop.goToPay")(function* (
  order: OrderRow,
  quote: Quote,
  { email, name, phone, address, delivery }: Answers,
) {
  const database = yield* Database;
  const { sql } = database;
  const refuse = yield* refuseIf;
  const { tax } = yield* shopOfSite;
  const { currency, things, lines, code, goods, discount, country } = quote;
  const say = checkoutWords[(yield* writingIn(order.language)).texts];
  const number = yield* numberOf(order);
  const total = goods - discount + delivery.price;

  const save = Effect.fnUntraced(
    function* (held: { payment: string; until: number }) {
      const usedCode = code.takes ? code.name : null;
      const now = yield* Clock.currentTimeMillis;
      const terms = new Set([
        String(number),
        email.toLowerCase(),
        ...wordsOf(name, order.language),
      ]);
      return [
        sql<object>`UPDATE shop_orders SET ${sql.update({
          email,
          name,
          phone,
          address: address && writeAddress(address),
          country,
          delivery_id: delivery.id,
          delivery_name: delivery.name,
          collects: Number(delivery.collects),
          currency,
          goods,
          code: usedCode,
          discount,
          delivery: delivery.price,
          total,
          tax: tax ? taxIn(total, tax.percent) : null,
          payment_id: held.payment,
          updated_at: now,
        })} WHERE id = ${order.id}`,
        sql<object>`DELETE FROM shop_order_lines WHERE order_id = ${order.id}`,
        ...things.map(
          ({ product, variant, title, options, sku, note, quantity, price }, position) =>
            sql<object>`INSERT INTO shop_order_lines ${sql.insert({
              id: crypto.randomUUID(),
              order_id: order.id,
              position,
              product,
              variant,
              title,
              options: writeOptions(options),
              sku,
              note,
              quantity,
              price,
              total: lines[position] ?? 0,
            })}`,
        ),
        sql<object>`DELETE FROM shop_order_terms WHERE order_id = ${order.id}`,
        sql<object>`INSERT INTO shop_order_terms (term, order_id)
        SELECT value, ${order.id} FROM json_each(${JSON.stringify([...terms])})`,
        ...(yield* keepStock(order.id, yield* thingsOf(order.id), held.until)),
        refuse(
          new Refusal({ code: "condition", message: "The code has been used up." }),
          `SELECT 1 FROM shop_codes c WHERE c.code = ? AND c.most <= c.used + (
          SELECT count(*) FROM shop_orders o WHERE o.code = c.code AND o.id <> ?
            AND o.state IN ('open', 'processing') AND EXISTS (
              SELECT 1 FROM shop_held h WHERE h.order_id = o.id AND h.until > ?))`,
          [usedCode, order.id, now],
        ),
      ];
    },
    Effect.provideService(Database, database),
  );

  const returnTo = new URL(order.return_to, "https://site.invalid");
  returnTo.searchParams.set("order", order.id);
  const { url } = yield* sell({
    goods: order.id,
    title: say.order(number),
    currency,
    lines: [
      ...things.map((thing, index) => ({
        title: code.takes ? say.withCode(nameOfThing(thing), code.name) : nameOfThing(thing),
        minor: lines[index] ?? 0,
      })),
      { title: delivery.name, minor: delivery.price },
    ],
    buyer: { name, email },
    returnTo: `${returnTo.pathname}${returnTo.search}`,
    cameFrom: yield* checkoutPath(order),
    save,
  });
  return url;
});
