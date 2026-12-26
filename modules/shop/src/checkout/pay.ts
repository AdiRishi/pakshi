import type { Place } from "@repo/addresses";
import { ask, Database, readerFor, transaction } from "@repo/module/runtime";
import { orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { refuseUsedUp } from "../cart/code.ts";
import { writeOptions } from "../catalogue/options.ts";
import { carryOut } from "../orders/carry-out.ts";
import { orderById, type OrderRow, writeAddress } from "../orders/rows.ts";
import { writeOrderTerms } from "../orders/terms.ts";
import { taxIn } from "../rules/totals.ts";
import { shopOfSite } from "../site.ts";
import { forVisitors } from "../texts/index.ts";
import type { Quote } from "./quote.ts";
import { checkoutPath } from "./start.ts";

/** What the buyer typed, once nothing is missing. */
export interface Answers {
  readonly email: string;
  readonly name: string;
  readonly phone: string | null;
  /** `null` if they collect the order. */
  readonly address: Place | null;
  readonly delivery: Quote["deliveries"][number];
}

const jumpAfterRestore = 10_000;

/** Gives the order a number, which it keeps. */
const numberOf = Effect.fnUntraced(function* (order: OrderRow) {
  if (order.number !== null) return order.number;
  const { sql, batch } = yield* Database;
  const restores = sql`(SELECT count(*) FROM pakshi_restores WHERE restored_at > 0)`;
  const [, , rows] = yield* batch([
    sql`UPDATE shop_last_number SET restores = ${restores},
      number = number + CASE WHEN restores = ${restores} THEN 1 ELSE ${jumpAfterRestore} END`,
    sql`UPDATE shop_orders SET number = (SELECT number FROM shop_last_number)
      WHERE id = ${order.id} AND number IS NULL`,
    sql<{ number: number }>`SELECT number FROM shop_orders WHERE id = ${order.id}`,
  ]).pipe(Effect.catchTag("RuleBroken", Effect.die));
  return (
    rows[0]?.number ?? (yield* Effect.die(new Error("The database didn't return the number.")))
  );
});

/**
 * Saves the order with its payment, so that both always have the same price, and says where the buyer
 * pays it. `null` if they were faster and have paid the price before.
 */
export const goToPay = Effect.fn("shop.goToPay")(function* (
  order: OrderRow,
  quote: Quote,
  { email, name, phone, address, delivery }: Answers,
) {
  const { sql } = yield* Database;
  const { tax } = yield* shopOfSite;
  const { currency, things, lines, code, subtotal, discount, country } = quote;
  // Every email about the order is in it.
  const { language } = order;
  const say = forVisitors.in(yield* readerFor(language));
  const number = yield* numberOf(order);
  const total = subtotal - discount + delivery.price;

  const usedCode = code.takes ? code.name : null;

  const returnTo = new URL(order.return_to, "https://site.invalid");
  returnTo.searchParams.set("order", order.id);
  const payment = {
    order: order.id,
    once: null,
    title: say("order", { number: String(number) }),
    amount: total,
    currency,
    buyer: { accountId: order.account_id, guest: order.guest, name, email },
    language,
    returnTo: `${returnTo.pathname}${returnTo.search}`,
    cameFrom: yield* checkoutPath(order),
  };
  yield* ask(orderMoney, "prepare", payment);
  return yield* transaction(
    Effect.gen(function* () {
      if ((yield* orderById(order.id))?.state !== "open") return null;
      yield* carryOut([
        yield* refuseUsedUp(order.id, usedCode),
        sql`UPDATE shop_orders SET ${sql.update({
          language,
          email,
          name,
          phone,
          address: address && writeAddress(address),
          country,
          delivery_id: delivery.id,
          delivery_name: delivery.name,
          collects: Number(delivery.collects),
          currency,
          subtotal,
          code: usedCode,
          discount,
          delivery: delivery.price,
          total,
          tax: tax ? taxIn(total, tax.percent) : null,
          updated_at: yield* Clock.currentTimeMillis,
        })} WHERE id = ${order.id}`,
        sql`DELETE FROM shop_order_lines WHERE order_id = ${order.id}`,
        ...things.map(
          ({ product, variant, title, options, sku, note, quantity, price }, position) =>
            sql`INSERT INTO shop_order_lines ${sql.insert({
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
        ...writeOrderTerms(sql, { id: order.id, number, email, name, language }),
      ]);
      return (yield* ask(orderMoney, "start", payment)).url;
    }),
  );
});
