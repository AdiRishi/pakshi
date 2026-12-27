import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { manualRefundName } from "../books/names.ts";
import type { Refund } from "../books/rows.ts";
import { Providers } from "../providers.ts";
import { wayOf } from "../rules/by-hand.ts";
import {
  byHand,
  fail,
  holdRestored,
  later,
  record,
  retryReturnCheck,
  sumOf,
  writeAnswer,
} from "./outcome.ts";
import { compareTakenBack } from "./taken-back.ts";

/** Asks the provider to give one part of the money back, or looks how that went. */
export const sendRefund = Effect.fnUntraced(function* (id: string) {
  for (;;) {
    const row = yield* (yield* Books).refunds.one(id);
    if (!row || row.lookAt === null) return;
    if (row.state === "done" && row.lookAt > (yield* Clock.currentTimeMillis)) return;
    if (yield* send(row)) return;
  }
});

/** `false` if something else changed it while the provider answered. */
const send = Effect.fnUntraced(function* (row: Refund) {
  const { refunds, attempts } = yield* Books;
  const attempt = yield* attempts.one(row.attemptId);
  if (!attempt)
    return yield* Effect.die(new Error(`Nobody paid what refund ${row.id} gives back.`));
  if (
    wayOf(attempt) ||
    (row.state === "done" && row.name === (yield* manualRefundName(attempt.id, row.id)))
  )
    return yield* writeAnswer(row, byHand(row, attempt.provider));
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
  const restored = row.state !== "done" && (yield* refunds.restored(row));
  if (!restored && (row.state === "asked" || row.state === "failed")) {
    // Somebody can have given it back in the provider's dashboard since the last try.
    const gone = yield* compareTakenBack(attempt).pipe(
      Effect.as(null),
      Effect.catchTag("ProviderUnclear", (error) => Effect.succeed(error)),
    );
    if (gone) return yield* writeAnswer(row, later(row, gone.message));
    if (!(yield* refunds.isStill(row))) return false;
  }
  const asked = { id: row.name, payment: attempt.reference, amount: sumOf(row) };
  const result = yield* (
    restored || row.state === "done" ? provider.lookRefund(asked) : provider.refund(asked)
  ).pipe(Effect.result);
  if (result._tag === "Failure")
    return yield* writeAnswer(
      row,
      result.failure._tag === "ProviderUnclear"
        ? later(row, result.failure.message)
        : fail(row, { because: "refused", said: result.failure.message }),
    );
  const standing = result.success;
  if (row.state === "done" && (!standing || standing.state === "processing"))
    return yield* writeAnswer(row, retryReturnCheck(row));
  // The provider can't rule out a separate bank transfer after the backup.
  if (!standing || (restored && standing.state === "failed"))
    return yield* writeAnswer(row, holdRestored(row));
  return yield* writeAnswer(row, record(row, standing, provider.name));
});
