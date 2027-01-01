import { moneyOf } from "@repo/definition/numbers/server";
import { day, hour } from "@repo/definition/time";
import { rowsOf, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import type { Refund } from "../books/rows.ts";
import type { Alert } from "../books/story.ts";
import { doAt, sendRefundJob } from "../jobs.ts";
import type { Amount, ProviderUnclear, Reason, RefundStanding } from "../provider/index.ts";
import { refundCurrencyError } from "../providers.ts";
import { announce } from "../receipts/announce.ts";
import { tellOrder } from "../settling/order-changed.ts";
import { refundAlert } from "./link.ts";
import { owedAgain, takeOut } from "./what-is-gone.ts";

export const refundOutcome = {
  asked: "pending",
  processing: "pending",
  done: "confirmed",
  failed: "refused",
  by_hand: "by_hand",
} as const satisfies Record<Refund["state"], string>;

/** A bank that refused once can say yes later, for example when the shop's balance is higher. */
const againAfter = [1, 24, 72].map((hours) => hours * hour);
/** Most take a few days. Stripe waits for up to 45 while the owner's balance is too low. */
const slowAfter = 7 * day;
const slowAlert = (id: string) => `slow:${id}`;
const lookAfter = (looks: number) => Math.min(24, 2 ** looks) * hour;

/** A buyer's bank can return a completed refund weeks later without a notice. */
export const returnedWithin = 45 * day;
const returnChecks = [day, 3 * day, 7 * day, 14 * day, 30 * day, returnedWithin];

export const verifyReturnNow = (lookAt: number) => ({ lookAt, tries: 1 });

const scheduleReturnCheck = Effect.fnUntraced(function* (id: string, doneAt: number | null) {
  if (doneAt === null) return null;
  const now = yield* Clock.currentTimeMillis;
  const delay = returnChecks.find((after) => doneAt + after > now);
  if (delay === undefined) return null;
  yield* doAt(sendRefundJob, id, doneAt + delay);
  return doneAt + delay;
});

const watchForReturn = Effect.fnUntraced(function* ({ id, doneAt }: Refund) {
  const lookAt = yield* scheduleReturnCheck(id, doneAt);
  yield* (yield* Books).refunds.update(id, { lookAt, tries: 0 });
});

export const sumOf = ({ amount: minorUnits, currency }: Refund) => ({ minorUnits, currency });

/**
 * Writes down what a provider said about a refund. `false` if something else changed it while the
 * provider answered. Then nobody knows which is newer, so the provider has to be asked again.
 */
export const writeAnswer = <E, R>(row: Refund, work: Effect.Effect<void, E, R>) =>
  transaction(
    Effect.gen(function* () {
      if (!(yield* (yield* Books).refunds.isStill(row))) return false;
      yield* work;
      return true;
    }),
  );

const retryLookup = Effect.fnUntraced(function* ({ id, tries }: Refund, delay: number) {
  const lookAt = (yield* Clock.currentTimeMillis) + delay;
  yield* (yield* Books).refunds.update(id, { tries: tries + 1, lookAt });
  yield* doAt(sendRefundJob, id, lookAt);
});

/** Only a notice or restore needs prompt retries, even after the last routine check. */
export const retryReturnCheck = (row: Refund) =>
  row.tries > 0 && row.tries <= 3
    ? retryLookup(row, lookAfter(row.tries - 1))
    : watchForReturn(row);

export const later = Effect.fnUntraced(function* (
  row: Refund,
  reason: Pick<ProviderUnclear, "message" | "keyRefused"> | { readonly disconnected: string },
) {
  if (row.state === "done") return yield* retryReturnCheck(row);
  yield* retryLookup(row, lookAfter(row.tries));
  if ("disconnected" in reason || reason.keyRefused || row.tries >= 3) {
    const { alertStaff } = yield* Books;
    const details = { refund: row.id, amount: sumOf(row) };
    yield* alertStaff(
      refundAlert(row.id),
      { payment: row.source },
      "disconnected" in reason
        ? { _tag: "refund_disconnected", ...details, provider: reason.disconnected }
        : { _tag: "refund_unclear", ...details, said: reason.message },
    );
  }
});

const waitForStaff = Effect.fnUntraced(function* (
  row: Refund,
  alert: Extract<Alert, { _tag: "refund_restored" | "refund_by_hand" }>,
) {
  const { refunds, alertStaff } = yield* Books;
  yield* refunds.update(row.id, { state: "by_hand", lookAt: null, countsAt: null });
  yield* alertStaff(refundAlert(row.id), { payment: row.source }, alert);
});

export const holdRestored = (row: Refund, lostRequest = false) =>
  waitForStaff(row, { _tag: "refund_restored", refund: row.id, amount: sumOf(row), lostRequest });

/** `account` is the one that has the money, if the keys are for another one. */
export const byHand = Effect.fnUntraced(function* (
  row: Refund,
  provider: string,
  account: string | null = null,
) {
  if (row.state === "done") return yield* (yield* Books).refunds.update(row.id, { lookAt: null });
  yield* waitForStaff(row, {
    _tag: "refund_by_hand",
    refund: row.id,
    amount: sumOf(row),
    provider,
    account,
  });
});

const readApproval = rowsOf(Schema.Struct({ approval: Schema.String }));

/** Writes down what the provider says about a refund that it knows. */
export const record = Effect.fnUntraced(function* (
  row: Refund,
  standing: RefundStanding,
  provider: string,
) {
  const { sql, refunds, alertOnce, solved, note } = yield* Books;
  if (standing.state === "failed") return yield* fail(row, standing.reason);
  const now = yield* Clock.currentTimeMillis;
  const about = { payment: row.source };
  const amount = sumOf(row);
  const countsAt = row.countsAt ?? now;
  if (standing.state === "processing") {
    const lookAt = now + lookAfter(row.tries);
    yield* refunds.update(row.id, { state: "processing", tries: row.tries + 1, lookAt, countsAt });
    yield* doAt(sendRefundJob, row.id, lookAt);
    yield* solved(refundAlert(row.id));
    const slow = { _tag: "refund_slow", amount, provider, since: row.createdAt } as const;
    if (now - row.createdAt >= slowAfter) yield* alertOnce(slowAlert(row.id), about, slow);
    return;
  }
  const gave = standing.amount;
  const error = refundCurrencyError(provider, amount.currency, gave);
  if (error) return yield* later(row, error);
  if (row.state === "done" && gave.minorUnits === amount.minorUnits)
    return yield* watchForReturn(row);
  const at = standing.at.getTime();
  if (gave.minorUnits > 0) {
    const [saved] =
      yield* readApproval(sql`INSERT INTO payments_refund_transfers (reference, refund, amount, currency, at)
      VALUES (${row.name}, ${row.id}, ${gave.minorUnits}, ${gave.currency}, ${at})
      ON CONFLICT (reference) DO NOTHING
      RETURNING (SELECT approval FROM payments_refund_requests WHERE id = ${row.request}) AS approval`);
    if (saved) {
      const transfer = {
        approval: saved.approval,
        reference: row.name,
        amount: gave.minorUnits,
        currency: gave.currency,
        at,
      };
      yield* announce({ _tag: "transfer", transfer }, [row.name], about);
    }
  }
  const doneAt = row.state === "done" ? row.doneAt : at;
  yield* refunds.update(row.id, {
    state: "done",
    amount: gave.minorUnits,
    doneAt,
    lookAt: yield* scheduleReturnCheck(row.id, doneAt),
    tries: 0,
    countsAt,
  });
  yield* solved(refundAlert(row.id));
  yield* solved(slowAlert(row.id));
  if (row.state !== "done") yield* note(about, { _tag: "went_back", amount: gave });
  if (gave.minorUnits !== amount.minorUnits) yield* correct(row, gave, provider);
});

/**
 * The provider gave back another amount than the books have, and the books follow it. Nothing goes
 * out by itself after that, because nobody knows why.
 */
const correct = Effect.fnUntraced(function* (row: Refund, gave: Amount, provider: string) {
  const { sql, payments, refunds, alertStaff } = yield* Books;
  const about = { payment: row.source };
  const asked = sumOf(row);
  const missing = moneyOf(asked.minorUnits, asked.currency).minus(
    moneyOf(gave.minorUnits, gave.currency),
  ).units;
  if (missing < 0) {
    const payment = yield* payments.one(row.source);
    // Otherwise it gives back a second payment for the same thing, and that one has no money here.
    if (payment?.paidBy === row.attemptId) {
      yield* takeOut(payment, -missing);
      yield* tellOrder(payment.goods);
    }
    return yield* alertStaff(`over:${row.id}`, about, {
      _tag: "refund_over",
      gave,
      asked,
      provider,
    });
  }
  const all = yield* refunds.find(sql`attempt_id = ${row.attemptId}`);
  const rest = yield* owedAgain(row, missing, all.length);
  yield* refunds.insert({ ...rest, state: "by_hand", lookAt: null, countsAt: null });
  const amount = { ...gave, minorUnits: missing };
  yield* alertStaff(refundAlert(rest.id), about, {
    _tag: "refund_short",
    refund: rest.id,
    amount,
    gave,
    asked,
    provider,
  });
});

// Leave room for a staff retry after correcting the problem and one further attempt if that fails.
// Recovery must be able to check every possible provider reference before sending money again.
export const lastRefundRetry = againAfter.length + 2;

export const retryName = (row: Pick<Refund, "attemptId" | "id">, failures: number) =>
  nameFor("refund", row.attemptId, row.id, failures);

/** A backup can predate both a refusal and its successful retry. */
export const laterRetry = Effect.fnUntraced(function* (
  row: Pick<Refund, "attemptId" | "id" | "failures">,
  id: string,
) {
  for (let failures = row.failures + 1; failures <= lastRefundRetry; failures++)
    if ((yield* retryName(row, failures)) === id) return failures;
  return null;
});

export const fail = Effect.fnUntraced(function* (row: Refund, reason: Reason) {
  const { refunds, alertStaff, solved } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const failures = row.failures + 1;
  const exhausted = failures > lastRefundRetry;
  const wait = againAfter[failures - 1];
  const lookAt = wait === undefined ? null : now + wait;
  yield* refunds.update(row.id, {
    state: exhausted ? "by_hand" : "failed",
    tries: 0,
    failures,
    lookAt,
    doneAt: null,
    countsAt: null,
    // The provider answers the same question the same way for good, so the next try is a new one.
    name: exhausted ? row.name : yield* retryName(row, failures),
  });
  yield* solved(slowAlert(row.id));
  if (lookAt !== null) yield* doAt(sendRefundJob, row.id, lookAt);
  yield* alertStaff(
    refundAlert(row.id),
    { payment: row.source },
    {
      _tag: "refund_failed",
      refund: row.id,
      amount: sumOf(row),
      reason,
      retry: exhausted ? "by_hand" : lookAt === null ? "staff" : "automatic",
    },
  );
});
