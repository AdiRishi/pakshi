import { Records } from "@repo/data";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { Goods, soldBy } from "../goods.ts";

/** Whose the places are that a payment keeps in a class or a calendar. */
export const holderOf = ({ accountId, guest, buyerEmail, id }: Payment) =>
  accountId ?? guest ?? buyerEmail ?? id;

/** Keeps the places of what a payment creates until then, or the goods that it pays for. */
export const holdLonger = Effect.fnUntraced(function* (payment: Payment, until: number) {
  const sold = soldBy(payment);
  if (!payment.creates.length && !sold) return [];
  const { payments } = yield* Books;
  const held = { until: new Date(until), by: holderOf(payment) };
  return [
    payments.update(payment.id, { heldUntil: until }),
    ...(sold ? yield* (yield* Goods).keep(sold, until) : []),
    ...(yield* (yield* Records).keep(payment.creates, held).pipe(
      // The site no longer has this collection, so nothing holds a place there either.
      Effect.catchTag("Refusal", () => Effect.succeed([])),
    )),
  ];
});

/** Others can have the places and the goods of a payment that nobody makes any more. */
export const freePlaces = Effect.fnUntraced(function* (payment: Payment) {
  const sold = soldBy(payment);
  if (sold) return yield* (yield* Goods).release(sold);
  return yield* (yield* Records)
    .release(payment.creates)
    .pipe(Effect.catchTag("Refusal", () => Effect.succeed([])));
});
