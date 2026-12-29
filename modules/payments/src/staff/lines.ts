import { Accounts } from "@repo/accounts";
import { write } from "@repo/definition/texts";
import { wireMoney } from "@repo/definition/wire";
import { Call, isOneOf, rowsOf, staffReader } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Books } from "../books/books.ts";
import { mayBePaid, silentPayments } from "../books/may-be-paid.ts";
import { orderOnHold } from "../books/order.ts";
import type { Payment, Subscription } from "../books/rows.ts";
import { Note } from "../books/story.ts";
import { uncountedOf } from "../books/uncounted.ts";
import { type MembershipLine, type PaymentLine, standings } from "../contract/staff.ts";
import { isTestAccount, testAccounts } from "../provider-tools/account.ts";
import { automaticRenewals, eachProviderOnce, Providers, providerTitle } from "../providers.ts";
import { endsUnpaid, isDueAtProvider, shownRenewal } from "../renewing/calendar.ts";
import { isBeingPaid } from "../renewing/next-payment.ts";
import { isKeptOpen } from "../renewing/unsettled.ts";
import { confirmedRefund, refundAmounts } from "../rules/money.ts";
import { isPaidUp } from "../rules/renewals.ts";
import { sayNote } from "../sentences.ts";
import { payUrl } from "../starting/addresses.ts";
import { accessOf, nextOf } from "./next-step.ts";

/** For payments in SQL. Money that is on its way counts too. */
export const isTestPayment = Effect.map(
  Books,
  ({ sql }) => sql`EXISTS (SELECT 1 FROM payments_attempts a WHERE a.payment_id = payments.id
    AND a.state IN ('processing', 'paid') AND a.account LIKE ${testAccounts})`,
);

/** A payment that the buyer owes, and not only something that somebody put aside. */
export const isBill = Effect.map(
  Books,
  ({ sql }) => sql`state = 'open' AND (for_id IS NOT NULL OR renewal = 1 OR bill IS NOT NULL)`,
);

/** Where a payment stands, as SQL, so that a list can also be narrowed by it. */
export const standing = `CASE
  WHEN state = 'paid' AND mistaken = 1 THEN 'mistaken'
  WHEN state = 'paid' AND iif(amount > 0, refunded >= amount, cancelled_at IS NOT NULL) THEN 'refunded'
  WHEN state = 'paid' THEN 'paid'
  WHEN state = 'processing' THEN 'processing'
  WHEN state = 'waiting' THEN 'later'
  WHEN state = 'closed' THEN iif(closed_because = 'failed', 'failed', 'cancelled')
  WHEN failed_at IS NOT NULL THEN 'failed'
  WHEN for_id IS NOT NULL OR renewal = 1 OR bill IS NOT NULL THEN 'open'
  ELSE 'started' END`;
const readStandings = rowsOf(
  Schema.Struct({
    id: Schema.String,
    standing: Schema.Literals(standings),
    isTest: Schema.BooleanFromBit,
    isUnsure: Schema.BooleanFromBit,
  }),
);

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

/** A closed bill is a loss for the full amount, even though no refund was sent. */
export const orderPayments = `SELECT id, goods, amount, refunded,
    state = 'paid' AND mistaken = 0 AS arrived, iif(state = 'closed', amount, refunded) AS lost
  FROM payments WHERE goods IS NOT NULL`;

/** Those of these payments of which some money is still on its way back. */
export const stillGoingBack = Effect.fnUntraced(function* (payments: readonly string[]) {
  const { sql } = yield* Books;
  const rows = yield* readIds(sql`SELECT source AS id FROM payments_refunds
    WHERE ${isOneOf(sql, "source", payments)} AND state <> 'done'
    UNION ALL SELECT payment_id FROM payments_attention
    WHERE solved_at IS NULL AND (alert ->> '_tag' = 'refund_match' OR alert ->> 'held' = 1)
      AND ${isOneOf(sql, "payment_id", payments)}`);
  return new Set(rows.map(({ id }) => id));
});

export const paymentLines = Effect.fnUntraced(function* (payments: readonly Payment[]) {
  const { sql } = yield* Books;
  const ids = payments.map(({ id }) => id);
  const found = yield* readStandings(sql`SELECT id, ${sql.literal(standing)} AS standing,
    ${yield* isTestPayment} AS isTest,
    state IN ('open', 'processing') AND id IN (${yield* silentPayments}) AS isUnsure
    FROM payments WHERE ${isOneOf(sql, "id", ids)}`);
  const known = new Map(found.map((one) => [one.id, one]));
  const unresolved = yield* stillGoingBack(ids);
  const attempts = payments.flatMap(({ paidBy, refunded }) => (refunded ? (paidBy ?? []) : []));
  const evidence = yield* (yield* Books).refunds.find(sql`${isOneOf(sql, "attempt_id", attempts)}
    AND (state <> 'done' OR kind = 'dispute')`);
  const byAttempt = Map.groupBy(evidence, (one) => one.attemptId);
  const uncounted = yield* uncountedOf(ids);
  const perhapsPaid = yield* mayBePaid(ids);
  const lines = payments.flatMap((payment) => {
    const about = known.get(payment.id);
    return about ? [{ payment, ...about }] : [];
  });
  return yield* Effect.forEach(lines, ({ payment, standing, isTest, isUnsure }) =>
    Effect.gen(function* () {
      const { id, title, amount, currency, refunded, buyerName, buyerEmail, state } = payment;
      const { disputed, goingBack } = refundAmounts(
        payment.paidBy ? (byAttempt.get(payment.paidBy) ?? []) : [],
      );
      const confirmed = payment.mistaken ? 0 : confirmedRefund({ refunded, disputed, goingBack });
      const isOpen = state === "open" && !uncounted.has(id) && !(yield* orderOnHold(payment));
      return {
        id,
        title,
        amount: wireMoney(amount, currency),
        refunded: refunded > 0 ? wireMoney(refunded, currency) : null,
        confirmed: wireMoney(confirmed, currency),
        disputed: wireMoney(disputed, currency),
        goingBack: wireMoney(goingBack, currency),
        isBack: refunded > 0 && !unresolved.has(id),
        standing,
        buyer: { name: buyerName, email: buyerEmail },
        at: payment.paidAt ?? payment.createdAt,
        subscription: payment.subscriptionId,
        dueOn: state === "open" ? payment.dueOn : null,
        isOpen,
        link: isOpen && !perhapsPaid.has(id) ? yield* payUrl(payment) : null,
        isUnsure,
        mayBePaid: (state === "open" || state === "processing") && perhapsPaid.has(id),
        isTest,
      } satisfies PaymentLine;
    }),
  );
});

function stateOf(one: Subscription, held: boolean): MembershipLine["state"] {
  const { state, renews, failedAt, replacedBy, paused, pausedUntil } = one;
  if (state === "ended" || state === "replaced") return "over";
  if (state === "waiting") return "waiting";
  if (isPaidUp(one)) return "paid_up";
  if (!renews || replacedBy !== null) return "stopped";
  if (pausedUntil !== null) return "on_a_break";
  if (paused) return "paused";
  if (held) return "held";
  return failedAt === null ? "active" : "failing";
}

/** A card from an earlier provider cannot put a link renewal on hold. */
export const heldMemberships = Effect.gen(function* () {
  const { sql, subscriptions } = yield* Books;
  const { payments } = (yield* Call).release.definition;
  const automatic = [];
  for (const [currency, name] of Object.entries(payments?.currencies ?? {})) {
    const terms = yield* automaticRenewals(name, currency);
    if (terms) automatic.push({ currency, name, account: terms.account, most: terms.most });
  }
  return sql`(schedule_zone IS NULL AND ${subscriptions.withoutApproval} AND EXISTS (
    SELECT 1 FROM json_each(${JSON.stringify(automatic)})
    WHERE value ->> 'currency' = currency AND value ->> 'name' = provider
      AND (value ->> 'account' IS NULL OR value ->> 'account' = account)
      AND (value ->> 'most' IS NULL OR price <= value ->> 'most')))`;
}).pipe(Effect.provideServiceEffect(Providers, eachProviderOnce));

/** What is known of the money for the next period. */
const bankOf = Effect.fnUntraced(function* (one: Subscription) {
  const id = one.nextPayment;
  return {
    isOnItsWay: yield* isBeingPaid(one),
    isKeptOpen: yield* isKeptOpen(one),
    mayBePaid:
      isDueAtProvider(one, yield* Clock.currentTimeMillis) ||
      (id !== null && (yield* mayBePaid([id])).has(id)),
  };
});

export const membershipLine = Effect.fnUntraced(function* (one: Subscription) {
  const renewal = yield* shownRenewal(one);
  const state = stateOf(one, renewal.kind === "held");
  const bank = yield* bankOf(one);
  const at = {
    waiting: one.startsAt,
    active: one.paidUntil,
    held: one.paidUntil,
    paused: one.paidUntil,
    on_a_break: one.pausedUntil ?? one.paidUntil,
    failing: endsUnpaid(one),
    stopped: one.paidUntil,
    paid_up: one.paidFrom,
    over: one.endedAt ?? one.paidUntil,
  };
  return {
    id: one.id,
    title: one.title,
    amount: wireMoney(one.price, one.currency),
    every: one.every,
    parts: one.times === null ? null : { paid: one.timesPaid, of: one.times },
    state,
    buyer: { name: one.buyerName, email: one.buyerEmail },
    at: at[state],
    paidUntil: one.paidUntil,
    renewal: renewal.kind,
    provider: one.provider === null ? null : yield* providerTitle(one.provider),
    next: nextOf(one, renewal, bank),
    access: accessOf(one, renewal, bank, yield* Clock.currentTimeMillis),
    isTest: one.account !== null && isTestAccount(one.account),
  } satisfies MembershipLine;
});

export const membershipLines = (plans: readonly Subscription[]) =>
  Effect.forEach(plans, membershipLine).pipe(
    Effect.provideServiceEffect(Providers, eachProviderOnce),
  );

/** Their account, also if they paid without signing in to it. */
export const accountOfBuyer = Effect.fnUntraced(function* ({
  accountId,
  buyerEmail,
}: Pick<Payment, "accountId" | "buyerEmail">) {
  if (accountId !== null || buyerEmail === null) return accountId;
  return yield* (yield* Accounts).findByEmail(buyerEmail);
});

export const staffName = Effect.map(Call, ({ staff }) => staff?.name ?? "");

const Told = Schema.Struct({ at: Schema.Int, note: Schema.fromJsonString(Note) });
const readStory = rowsOf(Told);

export const storyOf = Effect.fnUntraced(function* (about: Statement<object>) {
  const { sql } = yield* Books;
  const theirs = yield* staffReader;
  const story = yield* readStory(sql`SELECT at, note FROM payments_story WHERE ${about}
    ORDER BY number`);
  return story.map(({ at, note }) => ({ at, words: write(sayNote(note), theirs) }));
});

/** Whether one of these columns has what somebody typed. Empty text is everywhere. */
export const contains = Effect.fnUntraced(function* (
  typed: string,
  columns: readonly ("title" | "buyer_name" | "buyer_email")[],
) {
  const { sql } = yield* Books;
  const words = typed.toLowerCase();
  // `instr` has no signs with a meaning of their own, as LIKE has.
  return columns.map(
    (column) => sql`instr(lower(coalesce(${sql.literal(column)}, '')), ${words}) > 0`,
  );
});
