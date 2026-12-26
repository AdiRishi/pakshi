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
import { soldOut } from "../refusals.ts";
import { allot } from "../stock/allot.ts";
import { forVisitors } from "../texts/index.ts";
import { type Quote, totalWith } from "./quote.ts";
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
const linesFor = (
  order: string,
  { things, lines, hsCodes }: Quote,
  { name: title, price, taxes: taxed }: Answers["delivery"],
) => {
  const line = (position: number, value: number) => {
    const taxes = writeTaxes(taxed[position]?.taxes ?? []);
    return {
      id: crypto.randomUUID(),
      order_id: order,
      position,
      value,
      taxes,
      no_tax: taxed[position]?.noTax ?? null,
      unbilled_value: value,
      unbilled_taxes: taxes,
    };
  };
  return [
    ...things.map(
      ({ product, variant, title, options, sku, note, quantity, price, comesOn }, position) => {
        const amount = price * quantity;
        const value = lines[position] ?? 0;
        return {
          ...line(position, value),
          kind: "item",
          comes_on: comesOn,
          product,
          variant,
          title,
          options: writeOptions(options),
          sku,
          hs_code: hsCodes[position] ?? null,
          note,
          quantity,
          price,
          amount,
          discount: amount - value,
        };
      },
    ),
    {
      ...line(things.length, price),
      kind: "delivery",
      product: null,
      variant: null,
      title,
      options: writeOptions({}),
      sku: null,
      hs_code: null,
      note: "",
      quantity: 1,
      price,
      amount: price,
      discount: 0,
    },
  ];
};

/**
 * Saves the draft with its payment, so that both always have the same price. `null` if the buyer was
 * faster and has paid the price before.
 */
export const askForMoney = Effect.fn("shop.askForMoney")(function* (
  order: OrderRow,
  quote: Quote,
  { email, name, phone, address, delivery }: Answers,
) {
  const { sql } = yield* Database;
  const { currency, code, country } = quote;
  // Every email about the order is in it.
  const { language } = order;
  const say = forVisitors.in(yield* readerFor(language));

  const payment = {
    order: order.id,
    once: null,
    // The number comes with the money, and so does a title that has it.
    title: say("yourOrder"),
    amount: totalWith(quote, delivery),
    currency,
    buyer: { accountId: order.account_id, guest: order.guest, name, email },
    language,
    returnTo: order.return_to,
    cameFrom: yield* checkoutPath(order),
  };
  yield* ask(orderMoney, "prepare", payment);
  const lines = linesFor(order.id, quote, delivery);
  return yield* transaction(
    Effect.gen(function* () {
      if ((yield* orderById(order.id))?.status !== "draft") return null;
      const stocked = yield* allot(quote.things, order.id);
      if (
        quote.things.some(
          (thing, i) =>
            thing.comesOn !== stocked[i]?.comesOn || thing.quantity !== stocked[i]?.given,
        )
      )
        return yield* soldOut;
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
          issuer_id: quote.issuer,
          code: code.takes ? code.name : null,
          updated_at: now,
        })} WHERE id = ${order.id}`,
        sql`DELETE FROM shop_order_lines WHERE order_id = ${order.id}`,
        ...lines.map((line) => sql`INSERT INTO shop_order_lines ${sql.insert(line)}`),
        // Staff find it by its buyer, who may ask why it isn't there.
        ...writeOrderTerms(sql, { id: order.id, number: null, email, name, phone, language }),
        ...(yield* holdOrder(order.id, now + holdFor)),
      ]);
      return yield* ask(orderMoney, "start", payment);
    }),
  );
});
