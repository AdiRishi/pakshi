import { contract, type InputOf, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { reports } from "./questions.ts";

const list = Schema.Array(Schema.Struct({ name: Schema.String, count: Schema.Int }));
const totals = Schema.Struct({ views: Schema.Int, visits: Schema.Int });

export const visits = contract("visits", {
  operations: {
    ...reports,
    count: operation({
      says: "Counts a page view and, if this is the first page, a visit.",
      input: {
        page: Schema.String.check(
          Schema.isMaxLength(2000),
          Schema.isPattern(/^\/(?!\/)[^?#\\\p{Cc}]*$/u),
        ),
        campaign: Schema.optionalKey(Schema.String),
        arrival: Schema.NullOr(
          Schema.Struct({
            website: Schema.String.check(
              Schema.isMaxLength(253),
              Schema.isPattern(/^[a-z0-9.-]*$/u),
            ),
            country: Schema.String.check(Schema.isPattern(/^(?:[A-Z]{2}|T1)?$/u)),
          }),
        ),
      },
      output: Schema.Void,
      who: { visitor: true },
      waits: true,
      log: "never",
    }),
    track: operation({
      says: "Records a site event with the choices declared in analytics.events.",
      input: {
        name: Schema.String,
        properties: Schema.Record(Schema.String, Schema.String),
      },
      output: Schema.Void,
      who: { visitor: true },
      log: "never",
    }),
    look: operation({
      says: "Visits and page views on the site's clock, with the same period before.",
      input: { period: Schema.Literals(["today", "week", "month", "year"]) },
      output: Schema.Struct({
        status: Schema.Literals(["ready", "partial", "disabled", "unavailable"]),
        timeZone: Schema.String,
        mixedTimeZones: Schema.Boolean,
        /** Last event or collection check seen in the reporting window, in epoch milliseconds. */
        latestAt: Schema.NullOr(Schema.Int),
        /** Last successful read, unchanged on a cache hit or failed refresh. */
        refreshedAt: Schema.NullOr(Schema.Int),
        /** The latest read failed and this is the last good report for the same period. */
        stale: Schema.Boolean,
        first: Schema.String,
        last: Schema.String,
        now: Schema.NullOr(totals),
        before: Schema.NullOr(totals),
        points: Schema.Array(
          Schema.Struct({
            day: Schema.String,
            views: Schema.NullOr(Schema.Int),
            visits: Schema.NullOr(Schema.Int),
            before: Schema.NullOr(Schema.Int),
          }),
        ),
        pages: list,
        websites: list,
        countries: list,
        unknownCountry: Schema.NullOr(Schema.Int),
        direct: Schema.NullOr(Schema.Int),
      }),
      who: { staff: { can: "any staff" } },
      reads: true,
    }),
  },
});

export type View = InputOf<typeof visits, "count">;
export type Period = InputOf<typeof visits, "look">["period"];
export type Report = typeof visits.operations.look.output.Type;
