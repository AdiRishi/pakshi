import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const list = Schema.Array(Schema.Struct({ name: Schema.String, count: Schema.Int }));
const totals = Schema.Struct({ views: Schema.Int, visits: Schema.Int });

export const visits = contract("visits", {
  operations: {
    count: operation({
      says: "Counts a page view and, if this is the first page, a visit.",
      input: {
        page: Schema.String.check(
          Schema.isMaxLength(2000),
          Schema.isPattern(/^\/(?!\/)[^?#\\\p{Cc}]*$/u),
        ),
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
    look: operation({
      says: "Visits and page views on the site's clock, with the same period before.",
      input: { period: Schema.Literals(["today", "week", "month", "year"]) },
      output: Schema.Struct({
        first: Schema.String,
        last: Schema.String,
        now: totals,
        before: Schema.NullOr(totals),
        points: Schema.Array(
          Schema.Struct({
            day: Schema.String,
            visits: Schema.Int,
            before: Schema.NullOr(Schema.Int),
          }),
        ),
        pages: list,
        websites: list,
        countries: list,
      }),
      who: { staff: { can: "any staff" } },
      reads: true,
    }),
  },
});
