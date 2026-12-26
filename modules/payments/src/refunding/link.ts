import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import type { Attempt, Cause, Refund } from "../books/rows.ts";
import type { Amount, PaymentProvider } from "../provider/index.ts";

/** What names the alert for a refund that Pakshi can't send. */
export const refundAlert = (id: string) => `refund:${id}`;

/** Nobody has to say any more whether money from the provider was for this refund. */
export const noLongerInDoubt = Effect.fnUntraced(function* (marked: string) {
  const { sql } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  return sql`UPDATE payments_attention SET solved_at = ${now}
    WHERE solved_at IS NULL AND alert ->> '$.marked.refund' = ${marked}`;
});

/** Whether the provider never gave this back. It can have done so although its answer got lost. */
const isUnsent = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  attempt: Attempt,
  { name, amount: minorUnits, currency }: Refund,
) {
  if (!provider.refunds || attempt.reference === null) return true;
  const asked = { id: name, payment: attempt.reference, amount: { minorUnits, currency } };
  const standing = yield* provider.lookRefund(asked);
  return standing === null || standing.state === "failed";
});

/**
 * Finds the refunds of ours that money from outside stands for, so that nobody sends or counts them
 * too: those that Pakshi still has to send, and one that staff gave back in the dashboard and marked.
 * `rest` is what went back beside them.
 *
 * One of the same amount comes first, and of those the one that staff mark at this moment. If several
 * fit, the choice is the one after which no money can go out twice: first those that Pakshi sends by
 * itself, then those that wait for a person, and then the one that is marked already. If it wasn't
 * that one although it fits too, `inDoubt` has both, because only staff know which one it was.
 */
export const linkToOurs = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  attempt: Attempt,
  amount: Amount,
  cause: Cause,
  marking: string | null,
) {
  const { sql, refunds, solved } = yield* Books;
  const isMarked = sql`state = 'done' AND counts_at IS NOT NULL AND amount = ${amount.minorUnits}`;
  const ours = yield* refunds.find(sql`attempt_id = ${attempt.id}
    AND kind IN ('asked', 'undelivered') AND (state IN ('asked', 'failed', 'by_hand')
      OR ${cause._tag === "dashboard" ? isMarked : sql`0`})`);
  const free = yield* Effect.filter(ours, (row) => isUnsent(provider, attempt, row));
  const asked = yield* sql<{ marked: string }>`SELECT alert ->> '$.marked.refund' AS marked
    FROM payments_attention WHERE solved_at IS NULL AND alert ->> '_tag' = 'which_refund'`;
  const isAskedAbout = new Set(asked.map(({ marked }) => marked));
  const order = ({ id, state, lookAt, amount: owed }: Refund) => {
    const isSame = owed === amount.minorUnits;
    if (isSame && id === marking) return 0;
    if (state === "done") return isAskedAbout.has(id) ? 3.5 : 3;
    return (isSame ? 1 : 4) + (lookAt === null ? 1 : 0);
  };

  // Of several that are marked, the last one is the likeliest.
  const sorted = free.toSorted(
    (one, other) => order(one) - order(other) || (other.doneAt ?? 0) - (one.doneAt ?? 0),
  );
  const [first] = sorted;
  const marked = sorted.find(({ state }) => state === "done");
  const isDoubtful =
    first?.amount === amount.minorUnits && first.id !== marking && first !== marked;

  let rest = amount.minorUnits;
  let countsAt: number | null = null;
  const links = [];
  for (const row of sorted) {
    const part = Math.min(row.amount, rest);
    if (part === 0) break;
    rest -= part;
    // The bookkeeper may have a file with the one that was marked, so it stays on that day.
    countsAt ??= row.countsAt;
    const left = row.amount - part;
    links.push({
      took: { payment: row.paymentId, amount: part, refund: row.id },
      change: left
        ? together(
            refunds.change(row, { amount: left }),
            sql`UPDATE payments_attention SET alert = json_set(alert, '$.amount.minorUnits', ${left})
              WHERE about = ${refundAlert(row.id)}`,
          )
        : together(
            refunds.change(row, { state: "done", lookAt: null, countsAt: null }),
            yield* solved(refundAlert(row.id)),
            row.state === "done" && (yield* noLongerInDoubt(row.id)),
          ),
    });
  }
  return {
    rest,
    countsAt,
    inDoubt: isDoubtful && marked ? { marked, owed: first } : null,
    took: links.map(({ took }) => took),
    change: together(links.map(({ change }) => change)),
  };
});
