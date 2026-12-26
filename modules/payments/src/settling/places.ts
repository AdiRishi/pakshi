import { Records } from "@repo/data";
import { type Refusal, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { runTheirs } from "../books/theirs.ts";
import { payments as contract } from "../contract/index.ts";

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
  const { id, goods, creates } = payment;
  if (!creates.length && goods === null) return;
  yield* (yield* Books).payments.update(id, {
    heldUntil: Math.max(until, payment.heldUntil ?? 0),
  });
  if (goods !== null) yield* tell(contract, "kept", { order: goods, payment: id, until });
  const held = { until: new Date(until), by: holderOf(payment) };
  yield* runTheirs(ifThere((yield* Records).keep(creates, held)));
});

/** Others can have the places and the goods of a payment that nobody makes any more. */
export const freePlaces = Effect.fnUntraced(function* ({ id, goods, creates }: Payment) {
  if (goods !== null) yield* tell(contract, "released", { order: goods, payment: id });
  else yield* runTheirs(ifThere((yield* Records).release(creates)));
});
