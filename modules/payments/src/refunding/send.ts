import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { manualRefundName } from "../books/names.ts";
import type { Refund } from "../books/rows.ts";
import { traceProvider } from "../providers.ts";
import { wayOf } from "../rules/by-hand.ts";
import { findLostRefund, predatesRestore, refundRoute } from "./ask-first.ts";
import {
  byHand,
  fail,
  holdRestored,
  later,
  record,
  refundOutcome,
  retryReturnCheck,
  sumOf,
  writeAnswer,
} from "./outcome.ts";
import { compareTakenBack } from "./taken-back.ts";

export const sendRefund = Effect.fn("payments.reconcileRefund")(function* (id: string) {
  const { refunds } = yield* Books;
  for (;;) {
    const row = yield* refunds.one(id);
    if (!row || row.lookAt === null) return;
    if (row.state === "done" && row.lookAt > (yield* Clock.currentTimeMillis)) return;
    if (yield* send(row, "send")) return;
  }
});

/** A status check cannot start a transfer, even when the queued job has not run. */
export const checkRefund = Effect.fn("payments.checkRefund")(function* (row: Refund) {
  if (refundOutcome[row.state] === "pending") yield* send(row, "check");
});

/** `false` if something else changed it while the provider answered. */
const send = Effect.fnUntraced(function* (row: Refund, mode: "check" | "send") {
  const { refunds, attempts } = yield* Books;
  const attempt = yield* attempts.one(row.attemptId);
  if (!attempt)
    return yield* Effect.die(new Error(`Nobody paid what refund ${row.id} gives back.`));
  if (
    wayOf(attempt) ||
    (row.state === "done" && row.name === (yield* manualRefundName(attempt.id, row.id)))
  )
    return yield* writeAnswer(row, byHand(row, attempt.provider));
  yield* traceProvider(attempt.provider, attempt.account);
  const restored = row.state !== "done" && (yield* refunds.restored(row));
  const mayBeLost =
    !restored &&
    row.state === "asked" &&
    row.failures === 0 &&
    row.generation > 0 &&
    (yield* predatesRestore(attempt));
  const route = yield* refundRoute(attempt).pipe(Effect.result);
  if (route._tag === "Failure") {
    if (route.failure._tag !== "ProviderUnclear") return yield* route.failure;
    return yield* writeAnswer(row, later(row, route.failure));
  }
  if ("manual" in route.success) {
    const { manual, account } = route.success;
    if (row.state === "done" || row.state === "processing")
      return yield* writeAnswer(row, later(row, { disconnected: manual }));
    return yield* writeAnswer(
      row,
      mayBeLost ? holdRestored(row, true) : byHand(row, manual, account),
    );
  }
  const { provider, reference } = route.success;
  const canSend = mode === "send" && !restored && (row.state === "asked" || row.state === "failed");
  if (mayBeLost) {
    const prior = yield* findLostRefund(provider, row, reference, sumOf(row)).pipe(Effect.result);
    if (prior._tag === "Failure") {
      if (prior.failure._tag !== "ProviderUnclear") return yield* prior.failure;
      return yield* writeAnswer(row, later(row, prior.failure));
    }
    if (prior.success) {
      const { name, failures, standing } = prior.success;
      return yield* writeAnswer(
        row,
        Effect.gen(function* () {
          yield* refunds.update(row.id, { name, failures });
          if (standing.state === "failed") return yield* holdRestored(row, true);
          yield* record({ ...row, name, failures }, standing, provider.name);
        }),
      );
    }
  }
  if (canSend) {
    // Somebody can have given it back in the provider's dashboard since the last try.
    const unclear = yield* compareTakenBack(attempt).pipe(
      Effect.as(null),
      Effect.catchTag("ProviderUnclear", Effect.succeed),
    );
    if (unclear) return yield* writeAnswer(row, later(row, unclear));
    if (!(yield* refunds.isStill(row))) return false;
  }
  const asked = { id: row.name, payment: reference, amount: sumOf(row) };
  const result = yield* (canSend ? provider.refund(asked) : provider.lookRefund(asked)).pipe(
    Effect.result,
  );
  if (result._tag === "Failure") {
    const error = result.failure;
    if (error._tag === "ProviderRefused")
      return yield* writeAnswer(row, fail(row, { because: "refused", said: error.message }));
    return yield* writeAnswer(
      row,
      Effect.gen(function* () {
        // A lost reply can hide a completed transfer. Only look up this key until the bank answers.
        if (canSend && !error.keyRefused) yield* refunds.update(row.id, { state: "processing" });
        yield* later(row, error);
      }),
    );
  }
  const standing = result.success;
  if (mode === "check" && row.state === "asked" && !standing) return true;
  if (row.state === "done" && (!standing || standing.state === "processing"))
    return yield* writeAnswer(row, retryReturnCheck(row));
  // The provider can't rule out a separate bank transfer after the backup.
  if (restored && (!standing || standing.state === "failed"))
    return yield* writeAnswer(row, holdRestored(row));
  if (!standing)
    return yield* writeAnswer(
      row,
      later(row, {
        message: `${provider.name} no longer finds this refund.`,
        keyRefused: false,
      }),
    );
  return yield* writeAnswer(row, record(row, standing, provider.name));
});
