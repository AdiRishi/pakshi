import { write } from "@repo/definition/texts";
import { invoices } from "@repo/invoices/contract";
import type { InputOf } from "@repo/module/contract";
import {
  ask,
  Call,
  Database,
  type FindAttention,
  type FindWaiting,
  isOneOf,
  mayDo,
  Modules,
  mostCounted,
  seesAmounts,
  rowsOf,
  staffReader,
  staffRefusal,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Books, restoreGeneration } from "../books/books.ts";
import { Alert } from "../books/story.ts";
import type { Alerts, money } from "../contract/staff.ts";
import { decideTaken } from "../refunding/decide.ts";
import { holdRestored } from "../refunding/outcome.ts";
import { confirmDashboard } from "../refunding/transfers.ts";
import { matchAccess } from "../renewing/unsettled.ts";
import { takenByHand } from "../rules/by-hand.ts";
import { type LostSale, sayAlert } from "../sentences.ts";
import { siteTimeZone } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";
import { staffName, stillGoingBack } from "./lines.ts";

/** A stop can cut access short. A later payment supersedes the disputed period's deadline. */
function disputedAccessUntil(
  { accessUntil, expected }: Extract<Alert, { _tag: "schedule_mismatch" }>,
  paidUntil: number | null,
  end: number | null,
) {
  if (accessUntil === null || end === null) return accessUntil;
  return expected.from === paidUntil ? Math.min(accessUntil, end) : end;
}

const Row = Schema.Struct({
  about: Schema.String,
  payment: Schema.NullOr(Schema.String),
  subscription: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  buyer: Schema.NullOr(Schema.String),
  alert: Schema.String,
  restored: Schema.BooleanFromBit,
  stopped: Schema.BooleanFromBit,
  paidUntil: Schema.NullOr(Schema.Int),
  accessEnd: Schema.NullOr(Schema.Int),
  at: Schema.Int,
});
const read = rowsOf(Row);
/** One that nobody can read must not hide the others. */
const readAlert = Schema.decodeOption(Schema.fromJsonString(Alert));

const readRestores = rowsOf(Schema.Struct({ from: Schema.Int, until: Schema.Int }));
/** Cloudflare can give a state that is some minutes older than the moment that somebody asked for. */
const mayBeOlder = 3_600_000;

/**
 * What the money was for that only a provider knows, by its name there. The data went back to before
 * these sales, and their invoices didn't, because buyers have them.
 */
const findLostSales = Effect.fnUntraced(function* (lost: ReadonlySet<string>) {
  const sales = new Map<string, LostSale>();
  if (!lost.size) return sales;
  const { sql } = yield* Database;
  const restores = yield* readRestores(sql`SELECT taken_at AS "from", restored_at AS until
    FROM pakshi_restores WHERE restored_at > 0`);
  for (const { from, until } of restores) {
    const period = { source: "payments", from: from - mayBeOlder, until };
    const issued = yield* Effect.orDie(ask(invoices, "issued_between", period));
    for (const sale of issued)
      if (sale.sourceAttempt !== null && lost.has(sale.sourceAttempt))
        sales.set(sale.sourceAttempt, sale);
  }
  return sales;
});

/** What nobody has solved yet, the latest first. If there is more, each kind still has its latest. */
export const openAlerts = Effect.fnUntraced(function* (limit: number, about?: Statement<object>) {
  const { sql } = yield* Database;
  const alerts = yield* read(sql`SELECT a.about, a.payment_id AS payment,
      s.schedule_check IS NULL AS stopped, s.paid_until AS paidUntil,
      coalesce(s.ended_at, CASE WHEN s.renews = 0 OR s.schedule_check IS NULL THEN s.paid_until END) AS accessEnd,
      a.subscription_id AS subscription, coalesce(p.title, s.title) AS title,
      EXISTS (SELECT 1 FROM payments_refunds r WHERE r.id IN (a.alert ->> 'refund', a.alert ->> '$.owed.refund', a.alert ->> '$.marked.refund')
        AND r.generation <> (${restoreGeneration(sql)})) AS restored,
      coalesce(p.buyer_name, p.buyer_email, s.buyer_name, s.buyer_email) AS buyer, a.alert, a.at
    FROM payments_attention a LEFT JOIN payments p ON p.id = a.payment_id
      LEFT JOIN payments_subscriptions s ON s.id = a.subscription_id
    WHERE a.solved_at IS NULL AND ${about ?? sql`1`}
    ORDER BY row_number() OVER (PARTITION BY a.alert ->> '_tag' ORDER BY a.at DESC), a.at DESC
    LIMIT ${limit}`);
  const all = alerts
    .toSorted((one, other) => other.at - one.at)
    .map(({ stopped, paidUntil, accessEnd, ...row }) => {
      const alert = Option.getOrNull(readAlert(row.alert));
      if (alert?._tag === "schedule_mismatch")
        return {
          ...row,
          alert: {
            ...alert,
            billing: stopped ? ("stopped" as const) : alert.billing,
            accessUntil: disputedAccessUntil(alert, paidUntil, accessEnd),
          },
        };
      if (row.restored && alert && "refund" in alert)
        return {
          ...row,
          alert: {
            _tag: "refund_restored",
            refund: alert.refund,
            amount: alert.amount,
            lostRequest: false,
          } as const,
        };
      return { ...row, alert };
    });
  const sales = yield* findLostSales(
    new Set(all.flatMap(({ alert }) => (alert?._tag === "unknown_money" ? alert.reference : []))),
  );
  return all.map(({ title: sold, buyer: payer, alert, ...row }) => {
    const sale = alert?._tag === "unknown_money" ? sales.get(alert.reference) : undefined;
    const { title, buyer } = sale ?? { title: sold ?? payoutName(alert), buyer: payer };
    return { ...row, alert, sale, title: title && buyer ? `${title}, ${buyer}` : title };
  });
});

const payoutOf = (alert: Alert | null) => (alert && "payout" in alert ? alert.payout : null);

/** Such as "Stripe po_1RkX", for an alert that is about no payment. */
const payoutName = (alert: Alert | null) =>
  alert && "payout" in alert ? `${alert.provider} ${alert.reference}` : null;

const wantsDecision = (alert: Alert | null) =>
  alert?._tag === "taken_back" || alert?._tag === "won_back";

/** Why staff can't take it off the list, or `null` if they can. */
function whyItStays(alert: Alert | null) {
  switch (alert?._tag) {
    case "refund_failed":
      return alert.retry === "by_hand" ? forStaff.said("alert.retry.by_hand") : null;
    case "refund_match":
      return forStaff.said("refund.changed");
    case "refund_restored":
      return forStaff.said("alert.refund_restored", { amount: alert.amount });
    // Only the provider can confirm what happened to the invoice.
    case "schedule_unclear":
      return forStaff.said("alert.schedule_unclear");
    default:
      return null;
  }
}

export const alertsAbout = Effect.fnUntraced(function* (about?: Statement<object>) {
  const theirs = yield* staffReader;
  const timeZone = yield* siteTimeZone;
  const alerts = yield* openAlerts(50, about);
  return alerts.map(({ alert, sale, restored, ...row }) => ({
    ...row,
    words: write(sayAlert(alert, timeZone, sale), theirs),
    refund: alert && "refund" in alert ? alert.refund : null,
    payout: payoutOf(alert),
    invoice: alert?._tag === "schedule_mismatch" ? alert.invoice : null,
    isLostPayout: alert?._tag === "payout_failed" && alert.payout === null,
    canSolve: whyItStays(alert) === null,
    canTryAgain:
      !restored &&
      alert?._tag !== "refund_match" &&
      (alert?._tag !== "refund_restored" || !alert.lostRequest) &&
      (alert?._tag !== "refund_failed" || alert.retry !== "by_hand") &&
      (alert?._tag !== "refund_by_hand" || alert.provider !== takenByHand),
    isUncounted: alert?._tag === "uncounted",
    wantsDecision: wantsDecision(alert),
    asksWhichRefund: alert?._tag === "which_refund",
    heldRefund: alert?._tag === "which_refund" && alert.held ? alert.marked.refund : null,
    refundMatch:
      alert?._tag === "refund_match" ? { requested: alert.requested, taken: alert.taken } : null,
  })) satisfies Alerts;
});

export const listAlerts = () => alertsAbout();

/** How the refunds of an order stand across all its payments. */
export const refundsOf = Effect.fnUntraced(function* (payments: readonly string[]) {
  const { sql } = yield* Database;
  const alerts = yield* alertsAbout(isOneOf(sql, "a.payment_id", payments));
  const problems = alerts
    .filter(
      ({ refund, asksWhichRefund, refundMatch }) =>
        refund !== null || asksWhichRefund || refundMatch !== null,
    )
    .map(({ words }) => words);
  // The sentences have amounts in them, and whoever packs an order may not see any.
  const unseen = problems.length > 0 && !seesAmounts(yield* Call);
  return {
    isBack: (yield* stillGoingBack(payments)).size === 0,
    problems: unseen ? [write(forStaff.said("alert.refund_unseen"), yield* staffReader)] : problems,
  };
});

const readWaiting = rowsOf(
  Schema.Struct({
    count: Schema.Int,
    oldest: Schema.Null,
    newest: Schema.NullOr(Schema.Int),
  }),
);

/** How many alerts nobody has solved. */
export const findWaiting: FindWaiting<Database> = Effect.gen(function* () {
  if (!mayDo((yield* Call).staff, "payments.record")) return [];
  const { sql } = yield* Database;
  const [alerts] = yield* readWaiting(sql`
    SELECT count(*) AS count, NULL AS oldest, max(at) AS newest FROM (SELECT at FROM payments_attention
      WHERE solved_at IS NULL ORDER BY at DESC LIMIT ${mostCounted})`);
  if (!alerts?.count) return [];
  return [
    {
      ...alerts,
      needs: "payments.record",
      title: forStaff.said("home.alerts"),
      opens: { place: "payments" },
      isNamed: true,
    },
  ];
});

/** For Studio's first page. */
export const findAttention: FindAttention<Modules> = Effect.gen(function* () {
  const timeZone = yield* siteTimeZone;
  const alerts = yield* openAlerts(10);
  return alerts.map(({ alert, sale, title, at, payment, subscription }) => {
    const payout = payoutOf(alert);
    return {
      needs: "payments.record",
      section: "problem",
      kind: `payments.${alert?._tag ?? "unreadable"}`,
      title: title ?? forStaff.said("payments"),
      detail: sayAlert(alert, timeZone, sale),
      count: null,
      at,
      by: null,
      opens:
        payment !== null
          ? { place: "payment", id: payment }
          : subscription !== null
            ? { place: "subscription", id: subscription }
            : payout !== null
              ? { place: "payout", id: payout }
              : { place: "payments" },
    };
  });
});

export const markSolved = Effect.fnUntraced(function* ({ about }: InputOf<typeof money, "solved">) {
  const { sql, solved, refunds, note } = yield* Books;
  const [taken] = yield* openAlerts(1, sql`a.about = ${about}`);
  const why = whyItStays(taken?.alert ?? null);
  if (why) return yield* staffRefusal("condition", why);
  if (taken?.alert?._tag === "which_refund" && taken.alert.held) {
    const { marked, taken: reference } = taken.alert;
    const earlier = yield* refunds.one(marked.refund);
    if (earlier) {
      yield* holdRestored(earlier);
      yield* note(
        { payment: earlier.source },
        { _tag: "checked_transfer", staff: yield* staffName, taken: reference, same: false },
      );
    }
  }
  if (taken?.payment && wantsDecision(taken.alert))
    yield* decideTaken(taken.payment, { about, staff: yield* staffName });
  else {
    yield* solved(about);
    if (taken?.payment && taken.alert?._tag === "which_refund")
      yield* confirmDashboard(taken.payment, taken.alert.taken);
    yield* matchAccess(taken?.payment ?? null);
  }
});
