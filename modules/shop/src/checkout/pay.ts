import type { Place } from "@repo/addresses";
import { ask, Database, readerFor, Refusal, transaction } from "@repo/module/runtime";
import { closeUnpaid, holdFor, isSettled } from "@repo/payments";
import { orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { writeOptions } from "../catalogue/options.ts";
import { carryOut } from "../orders/carry-out.ts";
import { openFunding, paymentFor } from "../orders/funding.ts";
import { holdOrder } from "../orders/holds.ts";
import { describe } from "../orders/paying.ts";
import {
  orderById,
  type OrderRow,
  writeAddress,
  writeBilling,
  writeLocation,
  writePostage,
  writeTaxes,
  writeTaxTerms,
  writeRateSource,
} from "../orders/rows.ts";
import { placeOrder } from "../orders/steps.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { writeOrderTerms } from "../orders/terms.ts";
import { forVisitors } from "../texts/index.ts";
import { localQuote, type Quote } from "./quote.ts";
import { checkoutPath } from "./start.ts";

const tryAgain = new Refusal({
  code: "condition",
  message: "The provider doesn't say whether this order is paid. Try again in a minute.",
});

/** What the buyer typed, once nothing is missing. */
export interface Answers {
  readonly email: string;
  readonly name: string;
  readonly phone: string | null;
  readonly recipient: string | null;
  readonly billing: OrderRow["draft_billing"];
  /** `null` if they collect the order. */
  readonly address: Place | null;
  readonly delivery: Quote["deliveries"][number];
  readonly payBy: "online" | "cash";
}

/** The lines of an order, with the delivery and a fee as the last ones. Each has its tax by itself. */
export const linesFor = Effect.fnUntraced(function* (
  { id: order, language }: Pick<OrderRow, "id" | "language">,
  { things, facts }: Pick<Quote, "things" | "facts">,
  {
    delivery,
    lines,
    taxes: taxed,
    fee,
  }: {
    readonly delivery: Pick<Answers["delivery"], "name" | "price">;
    readonly lines: Quote["lines"];
    readonly taxes: Answers["delivery"]["taxes"];
    readonly fee: number;
  },
) {
  const say = forVisitors.in(yield* readerFor(language));
  const line = (position: number, value: number) => {
    const entries = taxed[position]?.taxes ?? [];
    const source = taxed[position]?.source;
    const taxes = writeTaxes(entries);
    return {
      id: crypto.randomUUID(),
      order_id: order,
      position,
      value,
      taxes,
      tax_rate: source ? writeRateSource(source) : null,
      unbilled_value: value,
      unbilled_taxes: taxes,
      sent_value: 0,
      sent_taxes: writeTaxes(entries.map((entry) => ({ ...entry, base: 0, amount: 0 }))),
      no_tax: taxed[position]?.noTax ?? null,
    };
  };
  const extra = (kind: "delivery" | "fee", position: number, title: string, price: number) => ({
    ...line(position, price),
    kind,
    product: null,
    variant: null,
    title,
    options: writeOptions({}),
    sku: null,
    tax_class: null,
    hs_code: null,
    note: "",
    quantity: 1,
    price,
    amount: price,
    discount: 0,
  });
  return [
    ...things.map(
      (
        { product, variant, title, options, sku, note, quantity, price, list, waiting, comesOn },
        position,
      ) => {
        const amount = price * quantity;
        const value = lines[position] ?? 0;
        return {
          ...line(position, value),
          kind: "item",
          list_id: list,
          quoted_waiting: waiting,
          quoted_comes_on: comesOn,
          product,
          variant,
          title,
          options: writeOptions(options),
          sku,
          tax_class: facts.get(variant)?.kind ?? null,
          hs_code: facts.get(variant)?.hsCode ?? null,
          note,
          quantity,
          price,
          amount,
          discount: amount - value,
        };
      },
    ),
    extra("delivery", things.length, delivery.name, delivery.price),
    ...(fee > 0 ? [extra("fee", things.length + 1, say("cash"), fee)] : []),
  ];
});

/** What saves a draft as the buyer has filled it in, and keeps its things for them. */
export const draftOf = Effect.fnUntraced(function* (
  order: OrderRow,
  quote: Quote,
  answers: Answers,
) {
  const { sql } = yield* Database;
  const { email, name, phone, address, delivery, payBy } = answers;
  const { currency, code, country } = quote;
  const { id, language } = order;
  // Preparing a payment may have waited outside this transaction.
  const current = yield* localQuote(
    quote.owner,
    order,
    quote.to,
    delivery.postage ? [delivery.postage] : [],
  );
  const way = current.deliveries.find((one) => one.id === delivery.id);
  const cash = payBy === "cash" ? delivery.cash : null;
  const { seen, terms, taxes } = cash ?? delivery;
  const confirmed = payBy === "cash" ? way?.cash?.seen : way?.seen;
  if (current.order !== id || confirmed !== seen || !current.market.countries.includes(country))
    return yield* new Refusal({
      code: "condition",
      message: "Review the changed cart before paying.",
    });
  const lines = yield* linesFor(order, quote, {
    delivery,
    taxes,
    lines: cash?.lines ?? quote.lines,
    fee: cash?.fee ?? 0,
  });
  const now = yield* Clock.currentTimeMillis;
  return [
    sql<object>`UPDATE shop_orders SET ${sql.update({
      language,
      email,
      name,
      phone,
      address: address && writeAddress(address),
      recipient: answers.recipient,
      draft_billing: writeBilling(answers.billing),
      country,
      delivery_id: delivery.id,
      delivery_location: delivery.location && writeLocation(delivery.location),
      delivery_help: delivery.help,
      postage: delivery.postage && writePostage(delivery.postage),
      collects: Number(delivery.collects),
      market: quote.market.id,
      quote_id: seen,
      quoted_at: now,
      promotion_discount: quote.discount,
      currency,
      issuer_id: quote.issuer,
      tax_terms: writeTaxTerms(terms),
      code: code.takes ? code.name : null,
      promotion_id: code.promotionId,
      pay_by: payBy,
      cash_unit: cash?.unit ?? 1,
      updated_at: now,
    })} WHERE id = ${id}`,
    sql<object>`DELETE FROM shop_order_lines WHERE order_id = ${id}`,
    ...lines.map((line) => sql<object>`INSERT INTO shop_order_lines ${sql.insert(line)}`),
    // Staff find it by its buyer, who may ask why it isn't there.
    ...writeOrderTerms(sql, { id, number: null, email, name, phone, language }),
    ...(yield* holdOrder(id, now + holdFor)),
  ];
});

/**
 * Saves the draft with its payment, so that both always have the same price. `null` if the buyer was
 * faster and has paid the price before.
 */
export const askForMoney = Effect.fn("shop.askForMoney")(function* (
  order: OrderRow,
  quote: Quote,
  answers: Answers,
) {
  const { email, name, delivery } = answers;
  const buyer = {
    ...order,
    name,
    email,
    currency: quote.currency,
    came_from: yield* checkoutPath(order),
  };
  const quoteChanged =
    order.quote_id !== null &&
    (order.quote_id !== delivery.seen || !Equal.equals(order.draft_billing, answers.billing));
  const payment = {
    ...(yield* paymentFor(buyer, delivery.deposit ?? delivery.total)),
    quoteChanged,
  };
  yield* ask(orderMoney, "prepare", payment);
  return yield* transaction(
    Effect.gen(function* () {
      const current = yield* orderById(order.id);
      if (current?.status !== "draft") return null;
      if (
        (current.quote_id !== order.quote_id && current.quote_id !== delivery.seen) ||
        !Equal.equals(current.draft_billing, order.draft_billing)
      )
        return yield* tryAgain;
      yield* carryOut(yield* draftOf(order, quote, answers));
      return yield* openFunding(buyer, delivery.deposit, quoteChanged);
    }),
  );
});

/**
 * Places an order that is paid at the door. `false` if the buyer has paid it in another way before, on a
 * page of the provider that is closed now.
 */
export const placeWithCash = Effect.fn("shop.placeWithCash")(function* (
  order: OrderRow,
  quote: Quote,
  answers: Answers,
) {
  const { id, payment_id: open } = order;
  // While the provider is silent, somebody can still be paying there.
  if (open !== null && !(yield* isSettled(open))) return yield* tryAgain;
  return yield* transaction(
    Effect.gen(function* () {
      if ((yield* orderById(id))?.status !== "draft") return false;
      if (open !== null) yield* closeUnpaid(open);
      const { sql } = yield* Database;
      yield* carryOut([
        ...(yield* draftOf(order, quote, answers)),
        sql`UPDATE shop_orders SET deposit = NULL, payment_id = NULL WHERE id = ${id}`,
      ]);
      const found = yield* describe(id);
      if (!found) return false;
      yield* placeOrder(found);
      yield* carryOut([yield* emailBuyer(id, { about: "placed", parcel: null })]);
      return true;
    }),
  );
});
