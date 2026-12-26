import type { SiteDefinition } from "@repo/definition";
import { dayOf } from "@repo/definition/values";
import { Call, Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { partsOf } from "../rules/tax.ts";

const Parts = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ name: Schema.String, ppm: Schema.Int })),
);
const writeParts = Schema.encodeSync(Parts);

const rateOf = Effect.fnUntraced(function* (timeZone: string) {
  const { sql } = yield* Database;
  const today = dayOf(yield* Clock.currentTimeMillis, timeZone);
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ parts: Parts }),
    execute: () => sql`SELECT parts FROM shop_tax_rates WHERE starts_on <= ${today}
      ORDER BY starts_on DESC LIMIT 1`,
  });
  const [rate] = yield* Effect.orDie(read());
  return { today, parts: rate?.parts ?? [] };
});

/** The tax in every price of the shop now. */
export const currentRate = Effect.gen(function* () {
  return (yield* rateOf((yield* Call).release.definition.timeZone)).parts;
});

/** The rate in the site's code counts from the release that brings it. Orders before that keep theirs. */
export const keepRate = Effect.fnUntraced(function* ({ timeZone, payments }: SiteDefinition) {
  const { sql } = yield* Database;
  const { today, parts } = yield* rateOf(timeZone);
  // Written where it was tomorrow already, before the site moved to a time zone further west.
  yield* sql`DELETE FROM shop_tax_rates WHERE starts_on > ${today}`;
  const [before, now] = [writeParts(parts), writeParts(partsOf(payments?.tax ?? null))];
  if (before === now) return;
  yield* sql`INSERT INTO shop_tax_rates (id, starts_on, parts)
    VALUES (${`site ${today}`}, ${today}, ${now})
    ON CONFLICT (id) DO UPDATE SET parts = excluded.parts`;
});
