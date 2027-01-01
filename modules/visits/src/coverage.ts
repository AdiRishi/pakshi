import { keepVisitsFrom } from "@repo/definition/hosting";
import { dayOf } from "@repo/definition/time";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Report } from "./contract.ts";
import { type Window, withGaps } from "./report.ts";

const readDays = rowsOf(Schema.Struct({ local_day: Schema.String, time_zone: Schema.String }));
const readRestores = rowsOf(Schema.Struct({ taken_at: Schema.Int, restored_at: Schema.Int }));

export const coverageFor = Effect.fnUntraced(function* (site: string) {
  const { sql } = yield* Database;
  const record = (zone: string, now: number) =>
    sql`INSERT INTO visits_gaps (site, local_day, time_zone, observed_at)
      VALUES (${site}, ${dayOf(now, zone)}, ${zone}, ${now})
      ON CONFLICT DO NOTHING`;
  const prune = (zone: string, now: number) =>
    sql`DELETE FROM visits_gaps WHERE local_day < ${keepVisitsFrom(dayOf(now, zone))}`;
  const apply = Effect.fnUntraced(function* (report: Report, window: Window) {
    const { previous, until, timeZone } = window;
    const days = yield* readDays(sql`SELECT local_day, time_zone FROM visits_gaps
      WHERE site = ${site} AND local_day >= ${previous} AND local_day < ${until}`);
    // A rewind can remove the only record of a failed delivery while the reader keeps its checks.
    const restores = yield* readRestores(sql`SELECT taken_at, restored_at FROM pakshi_restores
      WHERE restored_at > 0`);
    return withGaps(report, window, [
      ...days.map(({ local_day, time_zone }) => ({
        first: local_day,
        last: local_day,
        timeZone: time_zone,
      })),
      ...restores.map(({ taken_at, restored_at }) => ({
        first: dayOf(taken_at, timeZone),
        last: dayOf(restored_at, timeZone),
        timeZone,
      })),
    ]);
  });
  return { record, prune, apply };
});
