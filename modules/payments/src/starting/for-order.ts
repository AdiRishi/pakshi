import type { InputOf } from "@repo/module/contract";
import { Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { mayBePaid } from "../books/may-be-paid.ts";
import type { orderMoney } from "../contract/orders.ts";
import { checkKeys, providerNameFor } from "../providers.ts";
import { announce } from "../receipts/announce.ts";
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
  tax: null,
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
  billing: null,
  emailIsGiven: true,
  nameIsGiven: true,
});

export const checkOrderAmount = Effect.fnUntraced(function* (currency: string, minorUnits: number) {
  if (minorUnits === 0) return;
  yield* checkKeys(currency);
  yield* checkLeast(yield* providerNameFor(currency), { currency, minorUnits });
});

const unresolved = new Refusal({
  code: "condition",
  message: "Wait for the bank to confirm the earlier payment.",
});

export const preparePayment = Effect.fnUntraced(function* (input: ForOrder) {
  const sale = saleFor(input);
  yield* checkOrderAmount(input.currency, input.amount);
  const { open } = yield* findKnown(sale);
  if (
    open &&
    (input.quoteChanged ||
      !revisionOf(open, sale, orderBuyer(input.buyer)).unchanged ||
      (yield* mayBePaid([open.id])).has(open.id)) &&
    (yield* closePages(open)) === "unknown"
  )
    return yield* unresolved;
});

export const startPayment = Effect.fnUntraced(function* (input: ForOrder, balance = false) {
  const { payments, note, attempts, sql, payable } = yield* Books;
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
    ...(open && input.quoteChanged && { terms: crypto.randomUUID() }),
    ...(balance && { bill: purchase }),
    heldUntil: balance ? null : now + holdFor,
  };
  if (open) {
    // A second browser can start paying between preparation and the order transaction.
    if (
      (yield* mayBePaid([open.id])).has(open.id) ||
      (open.terms !== row.terms &&
        (yield* attempts.find(sql`payment_id = ${open.id} AND ${payable}`)).length)
    )
      return yield* unresolved;
    const { version: _, ...terms } = row;
    yield* payments.update(row.id, terms);
  } else {
    yield* payments.insert(row);
    yield* note({ payment: row.id }, { _tag: "started", title: row.title });
  }
  yield* askOrder(order);
  if (balance) yield* announce({ _tag: "asked" }, [row.id, row.terms], { payment: row.id });
  if (input.amount > 0) return { id: row.id, url: yield* payUrl(row) };
  yield* deliverForNothing(row.id);
  return { id: row.id, url: yield* returnUrl(returnTo, row) };
});
