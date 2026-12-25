import { Records } from "@repo/data";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";

/** Whose the places are that a payment keeps in a class or a calendar. */
export const holderOf = ({ accountId, guest, buyerEmail, id }: Payment) =>
  accountId ?? guest ?? buyerEmail ?? id;

/** Keeps the places of what a payment creates until then. */
export const holdLonger = Effect.fnUntraced(function* (payment: Payment, until: number) {
  if (!payment.creates.length) return [];
  const { payments } = yield* Books;
  const held = { until: new Date(until), by: holderOf(payment) };
  return [
    payments.update(payment.id, { heldUntil: until }),
    ...(yield* (yield* Records).keep(payment.creates, held).pipe(
      // The site no longer has this collection, so nothing holds a place there either.
      Effect.catchTag("Refusal", () => Effect.succeed([])),
    )),
  ];
});

/** Others can have the places of a payment that nobody makes any more. */
export const freePlaces = Effect.fnUntraced(function* ({ creates }: Payment) {
  return yield* (yield* Records)
    .release(creates)
    .pipe(Effect.catchTag("Refusal", () => Effect.succeed([])));
});
