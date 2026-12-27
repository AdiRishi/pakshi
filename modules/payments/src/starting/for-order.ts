import type { InputOf } from "@repo/module/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { orderMoney } from "../contract/orders.ts";
import { checkKeys, providerNameFor } from "../providers.ts";
import { answersAgain, purchaseName, type Sale } from "../rules/purchase.ts";
import { askOrder } from "../settling/order-changed.ts";
import { payUrl, returnUrl } from "./addresses.ts";
import { closePages, holdFor } from "./hold.ts";
import { checkLeast } from "./least.ts";
import { deliverForNothing } from "./nothing.ts";
import { newPayment, nextTerms, revisionOf } from "./terms.ts";

type ForOrder = InputOf<typeof orderMoney, "start">;

export const saleFor = ({
  order,
  once,
  title,
  amount,
  currency,
}: Pick<ForOrder, "order" | "once" | "title" | "amount" | "currency">): Sale => ({
  title,
  taxCode: null,
  amount: { minorUnits: amount, currency },
  first: null,
  goods: order,
  bill: null,
  creates: [],
  opens: null,
  until: null,
  every: null,
  times: null,
  for: null,
  once,
});

export const nameOrder = Effect.fnUntraced(function* ({
  order,
  title,
}: InputOf<typeof orderMoney, "name">) {
  const { sql, payments } = yield* Books;
  yield* payments.updateAll(sql`goods = ${order}`, { title });
});

/** The payment of this name that is open, or that somebody made already. */
export const findKnown = Effect.fnUntraced(function* (sale: Sale) {
  const { sql, payments } = yield* Books;
  const purchase = purchaseName(sale, null, null);
  const found = yield* payments.find(sql`purchase = ${purchase} AND state <> 'closed'`);
  return {
    purchase,
    settled: found.find((payment) => answersAgain(payment, sale)) ?? null,
    open: found.find(({ state }) => state === "open") ?? null,
  };
});

const orderBuyer = (buyer: ForOrder["buyer"]) => ({
  ...buyer,
  place: null,
  emailIsGiven: true,
  nameIsGiven: true,
});

export const preparePayment = Effect.fnUntraced(function* (input: ForOrder) {
  const sale = saleFor(input);
  const provider = yield* providerNameFor(input.currency);
  if (input.amount > 0) yield* checkKeys(input.currency);
  yield* checkLeast(provider, sale.amount);
  const { open } = yield* findKnown(sale);
  if (open && !revisionOf(open, sale, orderBuyer(input.buyer)).unchanged) yield* closePages(open);
});

export const startPayment = Effect.fnUntraced(function* (input: ForOrder) {
  const { payments, note } = yield* Books;
  const { order, language, returnTo, cameFrom, buyer } = input;
  const sale = saleFor(input);
  const { purchase, settled, open } = yield* findKnown(sale);
  if (settled) return { id: settled.id, url: yield* returnUrl(returnTo, settled) };

  const now = yield* Clock.currentTimeMillis;
  const spoken = { language, followsBrowser: false };
  const asked = { buyer: { ...buyer, place: null }, returnTo, cameFrom, metadata: {}, ...spoken };
  const known = orderBuyer(buyer);
  const row = {
    ...(open
      ? nextTerms(open, asked, sale, known)
      : newPayment(asked, sale, known, { purchase, extension: null, createdAt: now, ...spoken })),
    heldUntil: now + holdFor,
  };
  if (open) {
    const { version: _, ...terms } = row;
    yield* payments.update(row.id, terms);
  } else {
    yield* payments.insert(row);
    yield* note({ payment: row.id }, { _tag: "started", title: row.title });
  }
  yield* askOrder(order);
  if (input.amount > 0) return { id: row.id, url: yield* payUrl(row) };
  yield* deliverForNothing(row.id);
  return { id: row.id, url: yield* returnUrl(returnTo, row) };
});
