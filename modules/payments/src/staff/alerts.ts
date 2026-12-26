import { write } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  Database,
  type FindAttention,
  type FindWaiting,
  mayDo,
  mostCounted,
  seesAmounts,
  rowsOf,
  staffReader,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Books } from "../books/books.ts";
import { Alert } from "../books/story.ts";
import type { Alerts, money } from "../contract/staff.ts";
import { decideTaken } from "../refunding/decide.ts";
import { takenByHand } from "../rules/by-hand.ts";
import { sayAlert } from "../sentences.ts";
import { siteTimeZone } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";
import { staffName, stillGoingBack } from "./lines.ts";

const Row = Schema.Struct({
  about: Schema.String,
  payment: Schema.NullOr(Schema.String),
  subscription: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  buyer: Schema.NullOr(Schema.String),
  alert: Schema.String,
  at: Schema.Int,
});
const read = rowsOf(Row);
/** One that nobody can read must not hide the others. */
const readAlert = Schema.decodeOption(Schema.fromJsonString(Alert));

/** What nobody has solved yet, the latest first. */
export const openAlerts = Effect.fnUntraced(function* (limit: number, about?: Statement<object>) {
  const { sql } = yield* Database;
  const alerts = yield* read(sql`SELECT a.about, a.payment_id AS payment,
      a.subscription_id AS subscription, coalesce(p.title, s.title) AS title,
      coalesce(p.buyer_name, p.buyer_email, s.buyer_name, s.buyer_email) AS buyer, a.alert, a.at
    FROM payments_attention a LEFT JOIN payments p ON p.id = a.payment_id
      LEFT JOIN payments_subscriptions s ON s.id = a.subscription_id
    WHERE a.solved_at IS NULL AND ${about ?? sql`1`} ORDER BY a.at DESC LIMIT ${limit}`);
  return alerts.map(({ title, buyer, alert, ...row }) => ({
    ...row,
    alert: Option.getOrNull(readAlert(alert)),
    title: title && buyer ? `${title}, ${buyer}` : title,
  }));
});

export const alertsAbout = Effect.fnUntraced(function* (about?: Statement<object>) {
  const theirs = yield* staffReader;
  const timeZone = yield* siteTimeZone;
  const alerts = yield* openAlerts(50, about);
  return alerts.map(({ alert, ...row }) => ({
    ...row,
    words: write(sayAlert(alert, timeZone), theirs),
    refund: alert && "refund" in alert ? alert.refund : null,
    canTryAgain: alert?._tag !== "refund_by_hand" || alert.provider !== takenByHand,
    wantsDecision: alert?._tag === "taken_back" || alert?._tag === "won_back",
    asksWhichRefund: alert?._tag === "which_refund",
  })) satisfies Alerts;
});

export const listAlerts = () => alertsAbout();

/** How the refunds of a payment stand, for the order that it pays for. */
export const refundsOf = Effect.fnUntraced(function* (payment: string) {
  const { sql } = yield* Database;
  const alerts = yield* alertsAbout(sql`a.payment_id = ${payment}`);
  const problems = alerts
    .filter(({ refund, asksWhichRefund }) => refund !== null || asksWhichRefund)
    .map(({ words }) => words);
  // The sentences have amounts in them, and whoever packs an order may not see any.
  const unseen = problems.length > 0 && !seesAmounts(yield* Call);
  return {
    isBack: !(yield* stillGoingBack([payment])).has(payment),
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
export const findAttention: FindAttention<Database> = Effect.gen(function* () {
  const timeZone = yield* siteTimeZone;
  const alerts = yield* openAlerts(10);
  return alerts.map(({ alert, title, at, payment, subscription }) => ({
    needs: "payments.record",
    section: "problem",
    title: title ?? forStaff.said("payments"),
    detail: sayAlert(alert, timeZone),
    count: null,
    at,
    by: null,
    opens:
      payment !== null
        ? { place: "payment", id: payment }
        : subscription !== null
          ? { place: "subscription", id: subscription }
          : { place: "payments" },
  }));
});

export const markSolved = Effect.fnUntraced(function* ({ about }: InputOf<typeof money, "solved">) {
  const { sql, solved, wantsDecision } = yield* Books;
  const [taken] = yield* openAlerts(1, sql`a.about = ${about} AND ${wantsDecision}`);
  // They leave it as it is, and that is a decision too.
  if (taken?.payment) yield* decideTaken(taken.payment, yield* staffName);
  else yield* solved(about);
});
