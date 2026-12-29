import { isOneOf, Refusal, log, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { Books } from "../books/books.ts";
import { nameOfOnce } from "../books/names.ts";
import { Refund } from "../books/rows.ts";
import { compareAfterRestore } from "../notices/compare.ts";
import { Providers, providerTitle } from "../providers.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { ReadFacts } from "./facts.ts";
import { laterRetry } from "./outcome.ts";
import { compareTakenBack } from "./taken-back.ts";

/** The payments that brought the money of these, with credit from older ones. */
const sourcesOf = Effect.fnUntraced(function* ({ payments: all }: ReadFacts) {
  const { sql, payments } = yield* Books;
  const ids = all.flatMap(({ id, holdings }) => [id, ...holdings.map(({ source }) => source)]);
  return yield* payments.find(isOneOf(sql, "id", ids));
});

/**
 * Brings the books up to date before a refund is worked out from them. A notice can be late, and a
 * database that was put back doesn't know what went back since.
 */
export const askFirst = Effect.fnUntraced(function* (facts: ReadFacts) {
  const { sql, attempts } = yield* Books;
  const paidBy = (yield* sourcesOf(facts)).flatMap((source) => source.paidBy ?? []);
  const paid = yield* attempts.find(isOneOf(sql, "id", paidBy));
  const { get } = yield* Providers;
  for (const name of new Set(paid.map(({ provider }) => provider))) {
    // Without its keys nothing goes back now, and the job asks again.
    if ((yield* Effect.option(get(name)))._tag === "None") continue;
    yield* compareAfterRestore(name).pipe(
      Effect.catchTag("ProviderUnclear", ({ message }) =>
        Effect.flatMap(providerTitle(name), (title) =>
          Effect.fail(
            new Refusal({
              code: "condition",
              message: `A backup was put back, and Pakshi doesn't know yet what ${title} gave back since. ${message}`,
              fix: "Try again in a few minutes.",
              says: forStaff.said("refund.askingFirst", { provider: title }),
            }),
          ),
        ),
      ),
    );
  }
  for (const attempt of paid)
    yield* compareTakenBack(attempt).pipe(
      // The refund waits for the same provider, and asks once more before it goes out.
      Effect.catchTag("ProviderUnclear", (error) =>
        log.warning("Pakshi doesn't know what went back before a refund", error),
      ),
    );
});

const readTransfers = rowsOf(
  Schema.Struct({
    payment: Schema.String,
    ...Struct.pick(Refund.fields, ["attemptId", "id", "amount", "currency"]),
  }),
);

export const recoveredTransfers = Effect.fnUntraced(function* (
  facts: ReadFacts,
  target: string,
  once: string,
) {
  const { sql } = yield* Books;
  const payments = facts.payments.map(({ id }) => id);
  // A recovered refund may have used the last credit from an earlier payment.
  const forgotten = yield* readTransfers(sql`
    SELECT h.payment_id AS payment, r.attempt_id AS attemptId, r.id, r.amount, r.currency
    FROM payments_holdings h JOIN payments_refunds r ON r.source = h.source
    WHERE ${isOneOf(sql, "h.payment_id", payments)} AND r.cause ->> '_tag' = 'forgotten'`);
  const matched = [];
  for (const transfer of forgotten) {
    // For a forgotten refund the ID is the recovered provider reference. Later retries change name.
    const { attemptId, payment, id: reference } = transfer;
    const id = yield* nameOfOnce(attemptId, payment, target, once);
    if (id === reference || (yield* laterRetry({ id, attemptId, failures: 0 }, reference)) !== null)
      matched.push(transfer);
  }
  return matched;
});
