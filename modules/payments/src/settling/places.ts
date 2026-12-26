import { records } from "@repo/data/contract";
import { ask, Call, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { payments as contract } from "../contract/index.ts";

/** Whose the places are that a payment keeps in a class or a calendar. */
export const holderOf = ({ accountId, guest, buyerEmail, id }: Payment) =>
  accountId ?? guest ?? buyerEmail ?? id;

/** Without those whose collection the site no longer has. Nothing holds a place there either. */
const stillThere = Effect.fnUntraced(function* (creates: Payment["creates"]) {
  const { collections } = (yield* Call).release.definition;
  return creates.filter(({ collection }) => collection in collections);
});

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
  else {
    const hold = { until, by: holderOf(payment) };
    yield* ask(records, "keep", { records: yield* stillThere(creates), hold });
  }
});

/** Others can have the places and the goods of a payment that nobody makes any more. */
export const freePlaces = Effect.fnUntraced(function* ({ id, goods, creates }: Payment) {
  if (goods !== null) yield* tell(contract, "released", { order: goods, payment: id });
  else yield* ask(records, "release", { records: yield* stillThere(creates) });
});
