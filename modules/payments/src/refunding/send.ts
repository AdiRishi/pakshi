import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { nameFor } from "../books/names.ts";
import type { Refund } from "../books/rows.ts";
import { actAt } from "../jobs.ts";
import { moneyText } from "../money-text.ts";
import type { Reason, RefundStanding } from "../provider/index.ts";
import { Providers } from "../providers.ts";

const hour = 3_600_000;
/** A bank that refused once can say yes later, for example when the shop's balance is higher. */
const againAfter = [1, 24, 72].map((hours) => hours * hour);
const lookAfter = (looks: number) => Math.min(24, 2 ** looks) * hour;

/** Asks the provider to give one part of the money back, or looks how that went. */
export const sendRefund = (id: string) =>
  again(
    Effect.gen(function* () {
      const { save, refunds, attempts } = yield* Books;
      const row = yield* refunds.one(id);
      if (!row || row.lookAt === null) return;
      const attempt = yield* attempts.one(row.attemptId);
      if (!attempt)
        return yield* Effect.die(new Error(`Nobody paid what refund ${id} gives back.`));
      // The site has changed to another one, and the code of this one went with it.
      const { about, get } = yield* Providers;
      if (!(yield* about(attempt.provider))) return yield* byHand(row, attempt.provider);
      const provider = yield* get(attempt.provider).pipe(Effect.result);
      if (provider._tag === "Failure") return yield* later(row, provider.failure.message);
      if (provider.success.account !== attempt.account)
        return yield* byHand(row, provider.success.name, attempt.account);
      if (!provider.success.refunds || attempt.reference === null)
        return yield* byHand(row, provider.success.name);
      const { name, amount: minor, currency } = row;
      const asked = { id: name, payment: attempt.reference, amount: { minor, currency } };
      // What went back already is only looked at, so that it can't go back a second time.
      const standing = yield* (
        row.state === "done" ? provider.success.lookRefund(asked) : provider.success.refund(asked)
      ).pipe(Effect.result);
      if (standing._tag === "Success")
        return yield* standing.success
          ? record(row, standing.success, provider.success.name)
          : save(refunds.change(row, { lookAt: null }));
      return yield* standing.failure._tag === "ProviderUnclear"
        ? later(row, standing.failure.message)
        : fail(row, { because: "refused", said: standing.failure.message });
    }),
  );

const about = (row: Refund) => `refund:${row.id}`;
const sumOf = ({ amount: minor, currency }: Refund) => ({ minor, currency });

/** Nobody knows yet. Staff hear of it once that goes on, or at once if waiting can't help. */
const later = Effect.fnUntraced(function* (row: Refund, said: string, tellNow = false) {
  const { save, refunds, alertStaff } = yield* Books;
  const lookAt = (yield* Clock.currentTimeMillis) + lookAfter(row.tries);
  yield* save(
    together(
      refunds.change(row, { tries: row.tries + 1, lookAt }),
      yield* actAt("refund", row.id, lookAt),
      (tellNow || row.tries >= 3) &&
        (yield* alertStaff(
          about(row),
          { payment: row.source },
          { _tag: "refund_unclear", refund: row.id, amount: sumOf(row), said },
        )),
    ),
  );
});

/** `account` is the one that has the money, if the keys are for another one. */
const byHand = Effect.fnUntraced(function* (
  row: Refund,
  provider: string,
  account: string | null = null,
) {
  const { save, refunds, alertStaff } = yield* Books;
  // It went back already, and staff would give it back a second time.
  if (row.state === "done") return yield* save(refunds.change(row, { lookAt: null }));
  yield* save(
    together(
      refunds.change(row, { state: "by_hand", lookAt: null }),
      yield* alertStaff(
        about(row),
        { payment: row.source },
        { _tag: "refund_by_hand", refund: row.id, amount: sumOf(row), provider, account },
      ),
    ),
  );
});

const record = Effect.fnUntraced(function* (
  row: Refund,
  standing: RefundStanding,
  provider: string,
) {
  const { save, refunds, solved, note } = yield* Books;
  if (standing.state === "failed") return yield* fail(row, standing.reason);
  if (standing.state === "done") {
    const [gone, asked] = [standing.amount, sumOf(row)];
    if (gone.minor !== asked.minor || gone.currency !== asked.currency)
      return yield* later(
        row,
        `${provider} gave back ${moneyText(gone, "en")}, and not ${moneyText(asked, "en")}.`,
        true,
      );
    return yield* save(
      together(
        refunds.change(row, {
          state: "done",
          doneAt: standing.at.getTime(),
          lookAt: null,
        }),
        yield* solved(about(row)),
        row.state !== "done" &&
          (yield* note({ payment: row.source }, { _tag: "went_back", amount: asked })),
      ),
    );
  }
  const lookAt = (yield* Clock.currentTimeMillis) + lookAfter(row.tries);
  yield* save(
    together(
      refunds.change(row, { state: "processing", tries: row.tries + 1, lookAt }),
      yield* actAt("refund", row.id, lookAt),
    ),
  );
});

const fail = Effect.fnUntraced(function* (row: Refund, reason: Reason) {
  const { save, refunds, alertStaff } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const failures = row.state === "failed" ? row.tries + 1 : 1;
  const wait = againAfter[failures - 1];
  const lookAt = wait === undefined ? null : now + wait;
  yield* save(
    together(
      refunds.change(row, {
        state: "failed",
        tries: failures,
        lookAt,
        // The provider answers the same question the same way for good, so the next try is a new one.
        name: yield* nameFor("refund", row.attemptId, row.id, failures),
      }),
      lookAt !== null && (yield* actAt("refund", row.id, lookAt)),
      yield* alertStaff(
        about(row),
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
