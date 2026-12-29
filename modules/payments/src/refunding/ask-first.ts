import { isOneOf, Refusal, log, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { Books } from "../books/books.ts";
import { nameOfOnce } from "../books/names.ts";
import { type Attempt, Refund } from "../books/rows.ts";
import { compareAfterRestore } from "../notices/compare.ts";
import type { Amount, PaymentProvider } from "../provider/index.ts";
import { lookRefund, Providers, providerTitle } from "../providers.ts";
import { wayOf } from "../rules/by-hand.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { ReadFacts } from "./facts.ts";
import { lastRefundRetry, laterRetry, retryName } from "./outcome.ts";
import { compareTakenBack } from "./taken-back.ts";

/** The payments that brought the money of these, with credit from older ones. */
const sourcesOf = Effect.fnUntraced(function* ({ payments: all }: ReadFacts) {
  const { sql, payments } = yield* Books;
  const ids = all.flatMap(({ id, holdings }) => [id, ...holdings.map(({ source }) => source)]);
  return yield* payments.find(isOneOf(sql, "id", ids));
});

// Rebuilding a checkout or renewal changes its local creation time but preserves the bank's payment time.
export const predatesRestore = Effect.fnUntraced(function* ({ paidAt }: Attempt) {
  const { sql } = yield* Books;
  const [restore] = yield* sql`SELECT 1 FROM pakshi_restores
    WHERE restored_at > 0 AND restored_at >= ${paidAt} LIMIT 1`;
  return !!restore;
});

// Processing refunds can be absent from the list of completed transfers. A refusal may precede a later success.
export const findLostRefund = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  row: Pick<Refund, "attemptId" | "id">,
  payment: string,
  amount: Amount,
) {
  for (let failures = lastRefundRetry; failures >= 0; failures--) {
    const name = failures === 0 ? row.id : yield* retryName(row, failures);
    const standing = yield* lookRefund(provider, { id: name, payment, amount });
    if (standing) return { name, failures, standing };
  }
  return null;
});

export const refundRoute = Effect.fnUntraced(function* (attempt: Attempt) {
  const { about, get } = yield* Providers;
  const settings = yield* about(attempt.provider);
  if (!settings?.refunds) return { manual: settings?.title ?? attempt.provider, account: null };
  const found = yield* get(attempt.provider).pipe(Effect.result);
  if (found._tag === "Failure") {
    if (found.failure.keyRefused && (yield* predatesRestore(attempt)))
      return { manual: settings.title, account: null };
    return yield* found.failure;
  }
  const provider = found.success;
  if (provider.account !== attempt.account)
    return { manual: provider.name, account: attempt.account };
  if (!provider.refunds || attempt.reference === null)
    return { manual: provider.name, account: null };
  return { provider, reference: attempt.reference };
});

interface RefundReview {
  readonly target: string;
  readonly once: string;
  readonly checkDecision: boolean;
}

const needsVerification = Effect.fnUntraced(function* (
  facts: ReadFacts,
  attempt: Attempt,
  { target, once, checkDecision }: RefundReview,
) {
  if (wayOf(attempt) || !(yield* predatesRestore(attempt))) return false;
  const hold = staffRefusal("condition", forStaff.said("refund.checkTransfer"));
  const route = yield* refundRoute(attempt).pipe(
    Effect.catchTag("ProviderUnclear", () => Effect.fail(hold)),
  );
  if ("manual" in route) return true;
  // A transfer can follow its provider reference. Ending access needs the original decision.
  if (!checkDecision) return false;
  for (const payment of facts.payments) {
    const part = payment.holdings.find(({ source }) => source === attempt.paymentId);
    if (!part) continue;
    const id = yield* nameOfOnce(attempt.id, payment.id, target, once);
    const previous = yield* findLostRefund(
      route.provider,
      { id, attemptId: attempt.id },
      route.reference,
      {
        currency: attempt.currency,
        minorUnits: part.amount,
      },
    ).pipe(Effect.catchTag("ProviderUnclear", () => Effect.fail(hold)));
    if (previous) return yield* hold;
  }
  return false;
});

/**
 * Brings the books up to date before a refund is worked out from them. A notice can be late, and a
 * database that was put back doesn't know what went back since.
 */
export const askFirst = Effect.fnUntraced(function* (facts: ReadFacts, review?: RefundReview) {
  const { sql, attempts } = yield* Books;
  const paidBy = (yield* sourcesOf(facts)).flatMap((source) => source.paidBy ?? []);
  const paid = yield* attempts.find(isOneOf(sql, "id", paidBy));
  const { get } = yield* Providers;
  for (const [name, charges] of Map.groupBy(paid, ({ provider }) => provider)) {
    const current = yield* Effect.option(get(name));
    if (
      current._tag === "None" ||
      !charges.some(({ account }) => account === current.value.account)
    )
      continue;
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
  if (!review || (yield* attempts.generation) === 0) return [];
  if ((yield* recoveredTransfers(facts, review.target, review.once)).length) return [];
  const manual = [];
  for (const attempt of paid)
    if (yield* needsVerification(facts, attempt, review)) manual.push(attempt.id);
  return manual;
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
