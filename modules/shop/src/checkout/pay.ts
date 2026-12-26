import type { Place } from "@repo/addresses";
import { ask, Database, readerFor, transaction } from "@repo/module/runtime";
import { holdFor } from "@repo/payments";
import { orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { writeOptions } from "../catalogue/options.ts";
import { carryOut } from "../orders/carry-out.ts";
import { holdOrder } from "../orders/holds.ts";
import { orderById, type OrderRow, writeAddress, writeTaxes } from "../orders/rows.ts";
import { writeOrderTerms } from "../orders/terms.ts";
import { taxIn } from "../rules/tax.ts";
import { forVisitors } from "../texts/index.ts";
import type { Quote } from "./quote.ts";
import { currentRate } from "./rates.ts";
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

/** The lines of an order, with the delivery as the last one. Each has its tax by itself. */
const linesFor = Effect.fnUntraced(function* (
  order: string,
  { things, lines }: Quote,
  delivery: Answers["delivery"],
) {
  const rate = yield* currentRate;
  const line = (position: number, value: number) => {
    const taxes = writeTaxes(taxIn(value, rate));
    return {
      id: crypto.randomUUID(),
      order_id: order,
      position,
      value,
      taxes,
      unbilled_value: value,
      unbilled_taxes: taxes,
    };
  };
  const { name: title, price } = delivery;
  return [
    ...things.map(({ product, variant, title, options, sku, note, quantity, price }, position) => {
      const amount = price * quantity;
      const value = lines[position] ?? 0;
      return {
        ...line(position, value),
        kind: "item",
        product,
        variant,
        title,
        options: writeOptions(options),
        sku,
        note,
        quantity,
        price,
        amount,
        discount: amount - value,
      };
    }),
    {
      ...line(things.length, price),
      kind: "delivery",
      product: null,
      variant: null,
      title,
      options: writeOptions({}),
      sku: null,
      note: "",
      quantity: 1,
      price,
      amount: price,
      discount: 0,
    },
  ];
});

/**
 * Saves the draft with its payment, so that both always have the same price, and says where the buyer
 * pays it. `null` if they were faster and have paid the price before.
 */
export const goToPay = Effect.fn("shop.goToPay")(function* (
  order: OrderRow,
  quote: Quote,
  { email, name, phone, address, delivery }: Answers,
) {
  const { sql } = yield* Database;
  const { currency, code, subtotal, discount, country } = quote;
  // Every email about the order is in it.
  const { language } = order;
  const say = forVisitors.in(yield* readerFor(language));

  const returnTo = new URL(order.return_to, "https://site.invalid");
  returnTo.searchParams.set("order", order.id);
  const payment = {
    order: order.id,
    once: null,
    // The number comes with the money, and so does a title that has it.
    title: say("yourOrder"),
    amount: subtotal - discount + delivery.price,
    currency,
    buyer: { accountId: order.account_id, guest: order.guest, name, email },
    language,
    returnTo: `${returnTo.pathname}${returnTo.search}`,
    cameFrom: yield* checkoutPath(order),
  };
  yield* ask(orderMoney, "prepare", payment);
  const lines = yield* linesFor(order.id, quote, delivery);
  return yield* transaction(
    Effect.gen(function* () {
      if ((yield* orderById(order.id))?.status !== "draft") return null;
      const now = yield* Clock.currentTimeMillis;
      yield* carryOut([
        sql`UPDATE shop_orders SET ${sql.update({
          language,
          email,
          name,
          phone,
          address: address && writeAddress(address),
          country,
          delivery_id: delivery.id,
          collects: Number(delivery.collects),
          currency,
          code: code.takes ? code.name : null,
          updated_at: now,
        })} WHERE id = ${order.id}`,
        sql`DELETE FROM shop_order_lines WHERE order_id = ${order.id}`,
        ...lines.map((line) => sql`INSERT INTO shop_order_lines ${sql.insert(line)}`),
        // Staff find it by its buyer, who may ask why it isn't there.
        ...writeOrderTerms(sql, { id: order.id, number: null, email, name, phone, language }),
        ...(yield* holdOrder(order.id, now + holdFor)),
      ]);
      return (yield* ask(orderMoney, "start", payment)).url;
    }),
  );
});
