import { Database, type FindAttention } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { Alert } from "../books/story.ts";
import type { Alerts, StaffInput } from "../contract/staff.ts";
import { alertWords } from "../sentences.ts";
import { siteTimeZone } from "../site.ts";
import { stillGoingBack, theirLanguage } from "./lines.ts";

const Row = Schema.Struct({
  about: Schema.String,
  payment: Schema.NullOr(Schema.String),
  subscription: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  buyer: Schema.NullOr(Schema.String),
  alert: Schema.fromJsonString(Alert),
  at: Schema.Int,
});
const read = Schema.decodeUnknownEffect(Schema.Array(Row));

/** What nobody has solved yet, the latest first. */
const openAlerts = Effect.fnUntraced(function* (limit: number, about?: Statement<object>) {
  const { sql } = yield* Database;
  const rows = yield* sql<object>`SELECT a.about, a.payment_id AS payment,
      a.subscription_id AS subscription, coalesce(p.title, s.title) AS title,
      coalesce(p.buyer_name, p.buyer_email, s.buyer_name, s.buyer_email) AS buyer, a.alert, a.at
    FROM payments_attention a LEFT JOIN payments p ON p.id = a.payment_id
      LEFT JOIN payments_subscriptions s ON s.id = a.subscription_id
    WHERE a.solved_at IS NULL AND ${about ?? sql`1`} ORDER BY a.at DESC LIMIT ${limit}`;
  const alerts = yield* Effect.orDie(read(rows));
  return alerts.map(({ title, buyer, ...alert }) => ({
    ...alert,
    title: title && buyer ? `${title}, ${buyer}` : title,
  }));
});

export const alertsAbout = Effect.fnUntraced(function* (about?: Statement<object>) {
  const language = yield* theirLanguage;
  const timeZone = yield* siteTimeZone;
  const alerts = yield* openAlerts(50, about);
  return alerts.map(({ alert, ...row }) => ({
    ...row,
    words: alertWords(alert, timeZone)[language],
    refund: "refund" in alert ? alert.refund : null,
  })) satisfies Alerts;
});

/** How the refunds of a payment stand, for the order that it pays for. */
export const refundsOf = Effect.fnUntraced(function* (payment: string) {
  const { sql } = yield* Database;
  const alerts = yield* alertsAbout(sql`a.payment_id = ${payment}`);
  return {
    isBack: !(yield* stillGoingBack([payment])).has(payment),
    problems: alerts.flatMap(({ refund, words }) => (refund === null ? [] : [words])),
  };
});

/** For Studio's first page. */
export const findAttention: FindAttention<Database> = Effect.gen(function* () {
  const timeZone = yield* siteTimeZone;
  const alerts = yield* openAlerts(10);
  return alerts.map(({ alert, title, at, payment, subscription }) => ({
    area: "money",
    section: "problem",
    title: title ?? { en: "Payments", fr: "Paiements" },
    detail: alertWords(alert, timeZone),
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

export const markSolved = Effect.fnUntraced(function* ({ about }: StaffInput<"money.solved">) {
  const { save, solved } = yield* Books;
  yield* save(together(yield* solved(about)));
  return null;
});
