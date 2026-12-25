import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { nameFor } from "../books/names.ts";
import type { Refund } from "../books/rows.ts";
import { actAt } from "../jobs.ts";
import { moneyText } from "../money-text.ts";
import type { RefundStanding } from "../provider/index.ts";
import { Providers } from "../providers.ts";

const hour = 3_600_000;
/** A bank that refused once can say yes later, for example when the shop's balance is higher. */
const againAfter = [1, 24, 72].map((hours) => hours * hour);
const lookAfter = (looks: number) => Math.min(24, 2 ** looks) * hour;

/** Asks the provider to give one part of the money back, or looks how that went. */
export const sendRefund = (id: string) =>
  again(
    Effect.gen(function* () {
      const { refunds, attempts } = yield* Books;
      const row = yield* refunds.one(id);
      if (!row || row.lookAt === null) return;
      const attempt = yield* attempts.one(row.attemptId);
      if (!attempt?.reference) return yield* byHand(row, "Pakshi doesn't know the payment.");
      const provider = yield* (yield* Providers).get(attempt.provider).pipe(Effect.result);
      if (provider._tag === "Failure") return yield* later(row, provider.failure.message);
      if (provider.success.account !== attempt.account)
        return yield* byHand(
          row,
          `It was paid to the account ${attempt.account}, and the keys are for another one.`,
        );
      if (!provider.success.refunds)
        return yield* byHand(row, `${provider.success.name} only does this by hand.`);
      const { name, amount: minor, currency } = row;
      const asked = { id: name, payment: attempt.reference, amount: { minor, currency } };
      const standing = yield* provider.success.refund(asked).pipe(Effect.result);
      if (standing._tag === "Success") return yield* record(row, standing.success);
      return yield* standing.failure._tag === "ProviderUnclear"
        ? later(row, standing.failure.message)
        : record(row, { state: "failed", reason: standing.failure.message });
    }),
  );

const about = (row: Refund) => `refund:${row.id}`;
const sumOf = ({ amount: minor, currency }: Refund) => moneyText({ minor, currency }, "en");

const later = Effect.fnUntraced(function* (row: Refund, message: string) {
  const { save, refunds, alertStaff } = yield* Books;
  const lookAt = (yield* Clock.currentTimeMillis) + lookAfter(row.tries);
  yield* save(
    together(
      refunds.change(row, { tries: row.tries + 1, lookAt, reason: message }),
      yield* actAt("refund", row.id, lookAt),
      row.tries >= 3 &&
        (yield* alertStaff(
          about(row),
          { payment: row.source },
          `${sumOf(row)} should go back, and Pakshi can't tell whether it did. ${message}`,
        )),
    ),
  );
});

const byHand = Effect.fnUntraced(function* (row: Refund, reason: string) {
  const { save, refunds, alertStaff } = yield* Books;
  yield* save(
    together(
      refunds.change(row, { state: "by_hand", reason, lookAt: null }),
      yield* alertStaff(
        about(row),
        { payment: row.source },
        `Give ${sumOf(row)} back at the payment provider, and then say here that it is done. ${reason}`,
      ),
    ),
  );
});

const record = Effect.fnUntraced(function* (row: Refund, standing: RefundStanding) {
  const { save, refunds, alertStaff, solved, note } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  if (standing.state === "done")
    return yield* save(
      together(
        refunds.change(row, {
          state: "done",
          doneAt: standing.at.getTime(),
          lookAt: null,
          reason: null,
        }),
        yield* solved(about(row)),
        row.state !== "done" && (yield* note({ payment: row.source }, `${sumOf(row)} went back.`)),
      ),
    );
  if (standing.state === "processing") {
    const lookAt = now + lookAfter(row.tries);
    return yield* save(
      together(
        refunds.change(row, { state: "processing", tries: row.tries + 1, lookAt }),
        yield* actAt("refund", row.id, lookAt),
      ),
    );
  }
  const failures = row.state === "failed" ? row.tries + 1 : 1;
  const wait = againAfter[failures - 1];
  const lookAt = wait === undefined ? null : now + wait;
  yield* save(
    together(
      refunds.change(row, {
        state: "failed",
        tries: failures,
        reason: standing.reason,
        lookAt,
        // The provider answers the same question the same way for good, so the next try is a new one.
        name: yield* nameFor("refund", row.attemptId, row.id, failures),
      }),
      lookAt !== null && (yield* actAt("refund", row.id, lookAt)),
      yield* alertStaff(
        about(row),
        { payment: row.source },
        `The bank didn't take ${sumOf(row)} back. ${standing.reason}${lookAt === null ? " Give it back another way, and then say here that it is done." : " Pakshi tries again."}`,
      ),
    ),
  );
});
