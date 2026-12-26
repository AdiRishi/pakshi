import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { nameFor } from "../books/names.ts";
import type { Refund } from "../books/rows.ts";
import { doAt, sendRefundJob } from "../jobs.ts";
import { moneyText } from "../money-text.ts";
import type { Amount, Reason, RefundStanding } from "../provider/index.ts";
import { refundAlert } from "./link.ts";
import { owedAgain, takeOut } from "./what-is-gone.ts";

const hour = 3_600_000;
/** A bank that refused once can say yes later, for example when the shop's balance is higher. */
const againAfter = [1, 24, 72].map((hours) => hours * hour);
/** Most take a few days. Stripe waits for up to 45 while the owner's balance is too low. */
const slowAfter = 7 * 24 * hour;
const slowAlert = (id: string) => `slow:${id}`;
const lookAfter = (looks: number) => Math.min(24, 2 ** looks) * hour;

export const sumOf = ({ amount: minorUnits, currency }: Refund) => ({ minorUnits, currency });

/** Nobody knows yet. Staff hear of it once that goes on. */
export const later = Effect.fnUntraced(function* (row: Refund, said: string) {
  const { save, refunds, alertStaff } = yield* Books;
  const lookAt = (yield* Clock.currentTimeMillis) + lookAfter(row.tries);
  yield* save(
    together(
      refunds.change(row, { tries: row.tries + 1, lookAt }),
      yield* doAt(sendRefundJob, row.id, lookAt),
      row.state !== "done" &&
        row.tries >= 3 &&
        (yield* alertStaff(
          refundAlert(row.id),
          { payment: row.source },
          { _tag: "refund_unclear", refund: row.id, amount: sumOf(row), said },
        )),
    ),
  );
});

/** `account` is the one that has the money, if the keys are for another one. */
export const byHand = Effect.fnUntraced(function* (
  row: Refund,
  provider: string,
  account: string | null = null,
) {
  const { save, refunds, alertStaff } = yield* Books;
  // It went back already, and staff would give it back a second time.
  if (row.state === "done") return yield* save(refunds.change(row, { lookAt: null }));
  yield* save(
    together(
      refunds.change(row, { state: "by_hand", lookAt: null, countsAt: null }),
      yield* alertStaff(
        refundAlert(row.id),
        { payment: row.source },
        { _tag: "refund_by_hand", refund: row.id, amount: sumOf(row), provider, account },
      ),
    ),
  );
});

/** Writes down what the provider says about a refund that it knows. */
export const record = Effect.fnUntraced(function* (
  row: Refund,
  standing: RefundStanding,
  provider: string,
) {
  const { save, refunds, alertOnce, solved, note } = yield* Books;
  if (standing.state === "failed") return yield* fail(row, standing.reason);
  const now = yield* Clock.currentTimeMillis;
  const about = { payment: row.source };
  const amount = sumOf(row);
  const countsAt = row.countsAt ?? now;
  if (standing.state === "processing") {
    const lookAt = now + lookAfter(row.tries);
    const slow = { _tag: "refund_slow", amount, provider, since: row.createdAt } as const;
    return yield* save(
      together(
        refunds.change(row, { state: "processing", tries: row.tries + 1, lookAt, countsAt }),
        yield* doAt(sendRefundJob, row.id, lookAt),
        yield* solved(refundAlert(row.id)),
        now - row.createdAt >= slowAfter && (yield* alertOnce(slowAlert(row.id), about, slow)),
      ),
    );
  }
  const gave = standing.amount;
  if (gave.currency !== amount.currency)
    return yield* later(row, `${provider} gave back ${moneyText(gave, "en")}.`);
  yield* save(
    together(
      refunds.change(row, {
        state: "done",
        amount: gave.minorUnits,
        doneAt: standing.at.getTime(),
        lookAt: null,
        countsAt,
      }),
      yield* solved(refundAlert(row.id)),
      yield* solved(slowAlert(row.id)),
      row.state !== "done" && (yield* note(about, { _tag: "went_back", amount: gave })),
      gave.minorUnits !== amount.minorUnits && (yield* correct(row, gave, provider)),
    ),
  );
});

/**
 * The provider gave back another amount than the books have, and the books follow it. Nothing goes
 * out by itself after that, because nobody knows why.
 */
const correct = Effect.fnUntraced(function* (row: Refund, gave: Amount, provider: string) {
  const { sql, payments, refunds, alertStaff } = yield* Books;
  const about = { payment: row.source };
  const asked = sumOf(row);
  const missing = asked.minorUnits - gave.minorUnits;
  if (missing < 0) {
    const payment = yield* payments.one(row.source);
    // Otherwise it gives back a second payment for the same thing, and that one has no money here.
    const isTheirs = payment?.paidBy === row.attemptId;
    return together(
      isTheirs && (yield* takeOut(payment, -missing)).change,
      yield* alertStaff(`over:${row.id}`, about, { _tag: "refund_over", gave, asked, provider }),
    );
  }
  const all = yield* refunds.find(sql`attempt_id = ${row.attemptId}`);
  const rest = yield* owedAgain(row, missing, all.length);
  const amount = { ...gave, minorUnits: missing };
  return together(
    refunds.insert({ ...rest, state: "by_hand", lookAt: null, countsAt: null }),
    yield* alertStaff(refundAlert(rest.id), about, {
      _tag: "refund_short",
      refund: rest.id,
      amount,
      gave,
      asked,
      provider,
    }),
  );
});

export const fail = Effect.fnUntraced(function* (row: Refund, reason: Reason) {
  const { save, refunds, alertStaff, solved } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const failures = row.failures + 1;
  const wait = againAfter[failures - 1];
  const lookAt = wait === undefined ? null : now + wait;
  yield* save(
    together(
      refunds.change(row, {
        state: "failed",
        tries: 0,
        failures,
        lookAt,
        countsAt: null,
        // The provider answers the same question the same way for good, so the next try is a new one.
        name: yield* nameFor("refund", row.attemptId, row.id, failures),
      }),
      yield* solved(slowAlert(row.id)),
      lookAt !== null && (yield* doAt(sendRefundJob, row.id, lookAt)),
      yield* alertStaff(
        refundAlert(row.id),
        { payment: row.source },
        {
          _tag: "refund_failed",
          refund: row.id,
          amount: sumOf(row),
          reason,
          triesAgain: lookAt !== null,
        },
      ),
    ),
  );
});
