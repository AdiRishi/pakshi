import { Records } from "@repo/data";
import type { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { runTheirs } from "../books/theirs.ts";
import { Goods, soldBy } from "../goods.ts";

/** Whose the places are that a payment keeps in a class or a calendar. */
export const holderOf = ({ accountId, guest, buyerEmail, id }: Payment) =>
  accountId ?? guest ?? buyerEmail ?? id;

/** The site no longer has this collection, so nothing holds a place there either. */
const ifThere = <E, R>(work: Effect.Effect<readonly Statement<object>[], Refusal | E, R>) =>
  Effect.catchTag(work, "Refusal", () => Effect.succeed([]));

/**
 * Keeps the places of what a payment creates until then, or the goods that it pays for. It refuses if
 * somebody else has them by now.
 */
export const holdLonger = Effect.fnUntraced(function* (payment: Payment, until: number) {
  const sold = soldBy(payment);
  if (!payment.creates.length && !sold) return;
  yield* (yield* Books).payments.update(payment.id, { heldUntil: until });
  if (sold) yield* runTheirs((yield* Goods).keep(sold, until));
  const held = { until: new Date(until), by: holderOf(payment) };
  yield* runTheirs(ifThere((yield* Records).keep(payment.creates, held)));
});

/** Others can have the places and the goods of a payment that nobody makes any more. */
export const freePlaces = Effect.fnUntraced(function* (payment: Payment) {
  const sold = soldBy(payment);
  if (sold) return yield* runTheirs((yield* Goods).release(sold));
  yield* runTheirs(ifThere((yield* Records).release(payment.creates)));
});
