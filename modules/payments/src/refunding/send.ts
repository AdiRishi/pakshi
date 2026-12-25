import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import type { Attempt, Refund } from "../books/rows.ts";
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
      const books = yield* Books;
      const row = yield* books.refund(id);
      if (!row || row.lookAt === null) return;
      const attempt = yield* books.attempt(row.attemptId);
      if (!attempt?.reference) return yield* byHand(books, row, "Pakshi doesn't know the payment.");
      const provider = yield* (yield* Providers).get(attempt.provider).pipe(Effect.result);
      if (provider._tag === "Failure") return yield* later(books, row, provider.failure.message);
      if (provider.success.account !== attempt.account)
        return yield* byHand(
          books,
          row,
          `It was paid to the account ${attempt.account}, and the keys are for another one.`,
        );
      if (!provider.success.refunds)
        return yield* byHand(books, row, `${provider.success.name} only does this by hand.`);
      const { name, amount: minor, currency } = row;
      const asked = { id: name, payment: attempt.reference, amount: { minor, currency } };
      const standing = yield* provider.success.refund(asked).pipe(Effect.result);
      if (standing._tag === "Success") return yield* record(books, row, attempt, standing.success);
      return yield* standing.failure._tag === "ProviderUnclear"
        ? later(books, row, standing.failure.message)
        : record(books, row, attempt, { state: "failed", reason: standing.failure.message });
    }),
  );

const about = (row: Refund) => `refund:${row.id}`;
const sumOf = ({ amount: minor, currency }: Refund) => moneyText({ minor, currency }, "en");

const later = Effect.fnUntraced(function* (books: Books, row: Refund, message: string) {
  const { batch, now, update, refundUnchanged, alertStaff } = books;
  const lookAt = now + lookAfter(row.tries);
  yield* batch([
    refundUnchanged(row),
    update("payments_refunds", row.id, { tries: row.tries + 1, lookAt, reason: message }),
    yield* actAt("refund", row.id, lookAt),
    ...(row.tries >= 3
      ? [
          alertStaff(
            about(row),
            { payment: row.source },
            `${sumOf(row)} should go back, and Pakshi can't tell whether it did. ${message}`,
          ),
        ]
      : []),
  ]);
});

const byHand = Effect.fnUntraced(function* (books: Books, row: Refund, reason: string) {
  const { batch, update, refundUnchanged, alertStaff } = books;
  yield* batch([
    refundUnchanged(row),
    update("payments_refunds", row.id, { state: "by_hand", reason, lookAt: null }),
    alertStaff(
      about(row),
      { payment: row.source },
      `Give ${sumOf(row)} back at the payment provider, and then say here that it is done. ${reason}`,
    ),
  ]);
});

const record = Effect.fnUntraced(function* (
  books: Books,
  row: Refund,
  attempt: Attempt,
  standing: RefundStanding,
) {
  const { batch, now, update, refundUnchanged, alertStaff, solved, note } = books;
  if (standing.state === "done" && row.state === "done")
    return yield* update("payments_refunds", row.id, { lookAt: null });
  if (standing.state === "done")
    return yield* batch([
      refundUnchanged(row),
      update("payments_refunds", row.id, {
        state: "done",
        doneAt: standing.at.getTime(),
        lookAt: null,
        reason: null,
      }),
      solved(about(row)),
      note({ payment: row.source }, `${sumOf(row)} went back.`),
    ]);
  if (standing.state === "processing") {
    const lookAt = now + lookAfter(row.tries);
    return yield* batch([
      refundUnchanged(row),
      update("payments_refunds", row.id, { state: "processing", tries: row.tries + 1, lookAt }),
      yield* actAt("refund", row.id, lookAt),
    ]);
  }
  const failures = row.state === "failed" ? row.tries + 1 : 1;
  const wait = againAfter[failures - 1];
  const lookAt = wait === undefined ? null : now + wait;
  return yield* batch([
    refundUnchanged(row),
    update("payments_refunds", row.id, {
      state: "failed",
      tries: failures,
      reason: standing.reason,
      lookAt,
      // The provider answers the same question the same way for good, so the next try is a new one.
      name: yield* nameFor("refund", attempt.id, row.id, failures),
    }),
    ...(lookAt === null ? [] : [yield* actAt("refund", row.id, lookAt)]),
    alertStaff(
      about(row),
      { payment: row.source },
      `The bank didn't take ${sumOf(row)} back. ${standing.reason}${lookAt === null ? " Give it back another way, and then say here that it is done." : " Pakshi tries again."}`,
    ),
  ]);
});
