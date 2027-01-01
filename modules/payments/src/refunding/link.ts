import { exact } from "@repo/definition/numbers/server";
import { rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books, restoreGeneration } from "../books/books.ts";
import type { Attempt, Cause, Refund } from "../books/rows.ts";
import type { Amount, PaymentProvider } from "../provider/index.ts";
import { lookRefund } from "../providers.ts";
import { confirmDashboard } from "./transfers.ts";

const readResolved = rowsOf(Schema.Struct({ payment: Schema.String, reference: Schema.String }));

/** What names the alert for a refund that Pakshi can't send. */
export const refundAlert = (id: string) => `refund:${id}`;

/** Nobody has to say any more whether money from the provider was for this refund. */
export const noLongerInDoubt = Effect.fnUntraced(function* (marked: string) {
  const { sql } = yield* Books;
  const resolved =
    yield* readResolved(sql`UPDATE payments_attention SET solved_at = ${yield* Clock.currentTimeMillis}
    WHERE solved_at IS NULL AND alert ->> '$.marked.refund' = ${marked}
    RETURNING payment_id AS payment, alert ->> 'taken' AS reference`);
  for (const { payment, reference } of resolved) yield* confirmDashboard(payment, reference);
});

/** Whether the provider never gave this back. It can have done so although its answer got lost. */
export const isUnsent = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  attempt: Attempt,
  { name, amount: minorUnits, currency }: Refund,
) {
  if (!provider.refunds || attempt.reference === null) return true;
  const asked = { id: name, payment: attempt.reference, amount: { minorUnits, currency } };
  const standing = yield* lookRefund(provider, asked);
  return standing === null || standing.state === "failed";
});

/**
 * Whether each of these refunds was sent, as the provider said it before the transaction. Nobody can
 * ask in the middle of one, so it stops with those that nobody has asked about yet.
 */
export interface Sent {
  readonly refund: Refund;
  readonly isUnsent: boolean;
}
export class NotAskedYet extends Schema.TaggedError<NotAskedYet, { readonly brand: unique symbol }>(
  "@repo/payments/NotAskedYet",
)("NotAskedYet", {
  refunds: Schema.Array(Schema.String),
}) {}

const isSame = (one: Refund, other: Refund) =>
  one.name === other.name && one.state === other.state && one.amount === other.amount;

const readMarked = rowsOf(Schema.Struct({ marked: Schema.String }));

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
  attempt: Attempt,
  amount: Amount,
  cause: Cause,
  { marking, sent }: { readonly marking: string | null; readonly sent: ReadonlyMap<string, Sent> },
  restored: Refund | null,
) {
  const { sql, refunds, solved } = yield* Books;
  const isMarked = sql`state = 'done' AND counts_at IS NOT NULL AND amount = ${amount.minorUnits}`;
  // An equal amount on this payment cannot identify a transfer lost in a restore.
  const eligible = restored
    ? sql`amount = ${amount.minorUnits} AND id <> ${restored.id}
        AND (state <> 'done' OR generation = (${restoreGeneration(sql)}))`
    : sql`generation = (${restoreGeneration(sql)})`;
  const ours = yield* refunds.find(sql`attempt_id = ${attempt.id} AND ${eligible}
    AND kind IN ('asked', 'undelivered') AND (state IN ('asked', 'failed', 'by_hand')
      OR ${cause._tag === "dashboard" ? isMarked : sql`0`})`);
  const known = ours.map((row) => ({ row, said: sent.get(row.id) }));
  const unasked = known.filter(({ row, said }) => !said || !isSame(row, said.refund));
  if (unasked.length) return yield* new NotAskedYet({ refunds: unasked.map(({ row }) => row.id) });
  const free = known.flatMap(({ row, said }) => (said?.isUnsent ? [row] : []));
  const asked = yield* readMarked(sql`SELECT alert ->> '$.marked.refund' AS marked
    FROM payments_attention WHERE solved_at IS NULL AND alert ->> '_tag' = 'which_refund'`);
  const isAskedAbout = new Set(asked.map(({ marked }) => marked));
  const order = ({ id, state, lookAt, amount: owed }: Refund) => {
    const isSame = owed === amount.minorUnits;
    if (isSame && id === marking) return 0;
    if (state === "done") return isAskedAbout.has(id) ? 3.5 : 3;
    return (isSame ? 1 : 4) + (lookAt === null ? 1 : 0);
  };

  // Of several that are marked, the last one is the likeliest.
  const sorted = free.toSorted(
    (one, other) =>
      other.generation - one.generation ||
      order(one) - order(other) ||
      (other.doneAt ?? 0) - (one.doneAt ?? 0),
  );
  const [first] = sorted;
  const marked = sorted.find(({ state }) => state === "done") ?? restored;
  const isDoubtful =
    first?.amount === amount.minorUnits &&
    (restored !== null || first.id !== marking) &&
    first !== marked;

  let rest = amount.minorUnits;
  let countsAt: number | null = null;
  const took: Refund["took"][number][] = [];
  for (const row of sorted) {
    const part = Math.min(row.amount, rest);
    if (part === 0) break;
    rest = exact(rest).minus(part).units;
    // The bookkeeper may have a file with the one that was marked, so it stays on that day.
    countsAt ??= row.countsAt;
    took.push({ payment: row.paymentId, amount: part, refund: row.id });
    const left = exact(row.amount).minus(part).units;
    if (left) {
      yield* refunds.update(row.id, { amount: left });
      yield* sql`UPDATE payments_attention SET alert = json_set(alert, '$.amount.minorUnits', ${left})
        WHERE about = ${refundAlert(row.id)}`;
      continue;
    }
    yield* refunds.update(row.id, { state: "done", lookAt: null, countsAt: null });
    yield* solved(refundAlert(row.id));
    if (row.state === "done") yield* noLongerInDoubt(row.id);
  }
  return { rest, countsAt, inDoubt: isDoubtful && marked ? { marked, owed: first } : null, took };
});
