import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Refund } from "../books/rows.ts";
import { Providers } from "../providers.ts";
import { wayOf } from "../rules/by-hand.ts";
import { byHand, fail, later, record, sumOf, writeAnswer } from "./outcome.ts";
import { compareTakenBack } from "./taken-back.ts";

/** Asks the provider to give one part of the money back, or looks how that went. */
export const sendRefund = Effect.fnUntraced(function* (id: string) {
  for (;;) {
    const row = yield* (yield* Books).refunds.one(id);
    if (!row || row.lookAt === null) return;
    if (yield* send(row)) return;
  }
});

/** `false` if something else changed it while the provider answered. */
const send = Effect.fnUntraced(function* (row: Refund) {
  const { refunds, attempts } = yield* Books;
  const attempt = yield* attempts.one(row.attemptId);
  if (!attempt)
    return yield* Effect.die(new Error(`Nobody paid what refund ${row.id} gives back.`));
  if (wayOf(attempt)) return yield* writeAnswer(row, byHand(row, attempt.provider));
  // The site has changed to another one, and the code of this one went with it.
  const { about, get } = yield* Providers;
  if (!(yield* about(attempt.provider)))
    return yield* writeAnswer(row, byHand(row, attempt.provider));
  const found = yield* get(attempt.provider).pipe(Effect.result);
  if (found._tag === "Failure") return yield* writeAnswer(row, later(row, found.failure.message));
  const provider = found.success;
  if (provider.account !== attempt.account)
    return yield* writeAnswer(row, byHand(row, provider.name, attempt.account));
  if (!provider.refunds || attempt.reference === null)
    return yield* writeAnswer(row, byHand(row, provider.name));
  if (row.state === "asked" || row.state === "failed") {
    // Somebody can have given it back in the provider's dashboard since the last try.
    const gone = yield* compareTakenBack(attempt).pipe(
      Effect.as(null),
      Effect.catchTag("ProviderUnclear", (error) => Effect.succeed(error)),
    );
    if (gone) return yield* writeAnswer(row, later(row, gone.message));
    if (!(yield* refunds.isStill(row))) return false;
  }
  const asked = { id: row.name, payment: attempt.reference, amount: sumOf(row) };
  // What went back already is only looked at, so that it can't go back a second time.
  const standing = yield* (
    row.state === "done" ? provider.lookRefund(asked) : provider.refund(asked)
  ).pipe(Effect.result);
  if (standing._tag === "Success")
    return yield* writeAnswer(
      row,
      standing.success
        ? record(row, standing.success, provider.name)
        : Effect.asVoid(refunds.update(row.id, { lookAt: null })),
    );
  return yield* writeAnswer(
    row,
    standing.failure._tag === "ProviderUnclear"
      ? later(row, standing.failure.message)
      : fail(row, { because: "refused", said: standing.failure.message }),
  );
});
