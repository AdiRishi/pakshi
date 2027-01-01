import { StaffMoney } from "@repo/definition/schema";
import { daysBetween, isDay } from "@repo/definition/time";
import { operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

export const kinds = Schema.Literals([
  "page.view",
  "button.click",
  "link.click",
  "account.signed_in",
  "form.submitted",
  "order.paid",
]);
const event = Schema.Union([
  kinds,
  Schema.TemplateLiteral(["custom.", Schema.String]).check(
    Schema.isPattern(/^custom\.[a-z][a-zA-Z0-9_.-]{0,63}$/u),
  ),
]);
const by = Schema.Union([
  Schema.Literals(["event", "day", "page", "name", "referrer", "country", "campaign", "currency"]),
  Schema.TemplateLiteral(["property.", Schema.String]).check(
    Schema.isPattern(/^property\.[a-z][a-z0-9_-]{0,63}$/u),
  ),
]);
const match = Schema.Struct({
  event: Schema.optionalKey(event),
  filter: Schema.optionalKey(
    Schema.Struct({
      by,
      value: Schema.NonEmptyString.check(Schema.isMaxLength(2000)),
    }),
  ),
});
const card = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("counts"), match, by }),
  Schema.Struct({
    kind: Schema.Literal("funnel"),
    steps: Schema.Array(match).check(Schema.isBetweenLength(2, 6)),
  }),
  Schema.Struct({ kind: Schema.Literal("journeys"), start: match }),
  Schema.Struct({
    kind: Schema.Literal("attribution"),
    match,
    by: Schema.Literals(["campaign", "referrer"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("retention"),
    start: match,
    returning: match,
    days: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 90 })),
  }),
]);

const day = Schema.String.check(Schema.makeFilter(isDay));
export const question = Schema.Struct({
  first: day,
  last: day,
  cards: Schema.Array(card).check(Schema.isBetweenLength(1, 6)),
}).check(Schema.makeFilter(({ first, last }) => first <= last && daysBetween(first, last) < 92));

const series = Schema.Struct({
  rows: Schema.Array(
    Schema.Struct({
      label: Schema.NullOr(Schema.String),
      count: Schema.Int,
      eligible: Schema.optionalKey(Schema.Int),
      paid: Schema.Array(StaffMoney),
    }),
  ),
  omitted: Schema.Int,
});

export const exploration = Schema.Union([
  Schema.Struct({
    status: Schema.Literals(["disabled", "unavailable", "too_large", "outside_history"]),
    series: Schema.Null,
  }),
  Schema.Struct({
    status: Schema.Literals(["ready", "partial"]),
    timeZone: Schema.String,
    mixedTimeZones: Schema.Boolean,
    refreshedAt: Schema.Int,
    latestAt: Schema.NullOr(Schema.Int),
    linked: Schema.Boolean,
    events: Schema.Array(event),
    properties: Schema.Array(Schema.String),
    series: Schema.Array(series),
  }),
]);

export const dashboard = Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(80)),
  query: question,
});
const revision = Schema.Int.check(Schema.isGreaterThan(0));
const id = Schema.String.check(Schema.isUUID());
const saved = Schema.Struct({ id, revision, dashboard });
const who = { staff: { can: "website.analytics" } } as const;

export const reports = {
  explore: operation({
    says: "Runs up to six reports over the same 1 to 92 site calendar days. Linked reports use consenting history only.",
    input: { query: question },
    output: exploration,
    who,
    reads: true,
  }),
  dashboards: operation({
    says: "The team's saved Visits dashboards and current custom event choices.",
    input: {},
    output: Schema.Struct({
      saved: Schema.Array(saved),
      events: Schema.Record(
        Schema.String,
        Schema.Record(Schema.String, Schema.Array(Schema.String)),
      ),
      identity: Schema.Boolean,
    }),
    who,
    reads: true,
  }),
  save_dashboard: operation({
    says: "Creates a Visits dashboard or updates the revision that staff opened.",
    input: { dashboard, replace: Schema.optionalKey(Schema.Struct({ id, revision })) },
    output: Schema.Union([saved, Schema.Literals(["changed", "full"])]),
    who,
    log: "never",
  }),
  delete_dashboard: operation({
    says: "Deletes a saved dashboard if nobody has edited it since it was opened.",
    input: { id, revision },
    output: Schema.Boolean,
    who,
    log: "never",
  }),
};

export type Query = typeof question.Type;
export type Exploration = typeof exploration.Type;
export type Series = typeof series.Type;
export type Match = typeof match.Type;
export type Group = typeof by.Type;
export type EventName = typeof event.Type;
