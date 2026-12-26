import { records } from "@repo/data/contract";
import { ask, Call, type Refusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { runTheirs } from "../books/theirs.ts";
import { isTheirs, type Sale } from "../rules/purchase.ts";
import { askOrder } from "../settling/order-changed.ts";
import { freePlaces, holderOf } from "../settling/places.ts";
import { close } from "../settling/settle.ts";
import type { KnownBuyer } from "./buyer.ts";

/** Longer than a page at a provider stays open, so that a place never goes while somebody pays. */
export const holdFor = 40 * 60_000;

/**
 * Closes the pages of providers that are open for a payment, before its terms change. `true` if the
 * buyer was faster, so that the payment counts as it was.
 */
export const closePages = Effect.fnUntraced(function* ({ id }: Payment) {
  const { sql, attempts, payable } = yield* Books;
  let isPaid = false;
  for (const attempt of yield* attempts.find(sql`payment_id = ${id} AND ${payable}`)) {
    const outcome = yield* close(attempt);
    isPaid ||= outcome === "paid" || outcome === "processing";
  }
  return isPaid;
});

/** What the shop saves about an order in the transaction that opens or changes its payment. */
export type SaveGoods = Effect.Effect<readonly Statement<object>[], Refusal | SqlError, Call>;

/**
 * Makes what keeps the places of what it creates while they pay, or the goods. Files that the site
 * gave are uploaded here, so this waits. What it gives is for the transaction that saves the payment.
 */
export const prepareHold = Effect.fnUntraced(function* (
  payment: Payment,
  sale: Sale,
  known: Payment | null,
  saveGoods: SaveGoods | null,
) {
  if (!sale.creates.length && !saveGoods) return Effect.void;
  const { payments } = yield* Books;
  const until = (yield* Clock.currentTimeMillis) + holdFor;
  const by = holderOf(payment);
  const holdWith = <E, R>(work: Effect.Effect<void, E, R>) =>
    Effect.andThen(payments.update(payment.id, { heldUntil: until }), work);
  if (saveGoods)
    return Effect.andThen(
      holdWith(runTheirs(saveGoods)),
      Effect.asVoid(askOrder(payment.goods)),
    );
  if (known && (yield* Call).files.length === 0)
    return holdWith(ask(records, "keep", { records: known.creates, hold: { until, by } }));
  const collections = (yield* Call).release.definition.collections;
  const made = sale.creates.map((record, index) => ({
    ...record,
    id: payment.creates[index]?.id ?? record.id,
    accountId: collections[record.collection]?.owned ? payment.accountId : null,
    paymentId: payment.id,
  }));
  const areTheirs = (yield* Call).visitor !== null;
  const ready = yield* ask(records, "prepare", { records: made, areTheirs });
  return holdWith(ask(records, "hold", { records: ready, until, by }));
});

/** Closes other payments of this buyer that hold places in the same collections. */
export const releaseOthers = Effect.fnUntraced(function* (payment: Payment, buyer: KnownBuyer) {
  const { sql, payments } = yield* Books;
  const others = (yield* payments.find(sql`state = 'open' AND id <> ${payment.id}
    AND (account_id = ${buyer.accountId} OR guest = ${buyer.guest})
    AND held_until > ${yield* Clock.currentTimeMillis}`)).filter(
    (other) =>
      isTheirs(other, buyer) &&
      other.creates.some(({ collection }) =>
        payment.creates.some((record) => record.collection === collection),
      ),
  );
  for (const other of others)
    if (!(yield* closePages(other))) yield* transaction(releaseOne(other));
  return others.length > 0;
});

const releaseOne = Effect.fnUntraced(function* (payment: Payment) {
  const { payments } = yield* Books;
  if ((yield* payments.one(payment.id))?.state !== "open") return;
  yield* payments.close(payment.id, "started_another");
  yield* freePlaces(payment);
});
