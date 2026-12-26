import { job } from "@repo/module/contract";
import { tellAt } from "@repo/module/host";
import { type Jobs, Database, doing, type Module, nightly, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Bindings } from "../bindings.ts";
import { forStaff } from "../texts/staff/index.ts";

const start = job("backups.copy", {});
const delay = 2 * 86_400_000;
const dates = rowsOf(Schema.Struct({ since: Schema.Int }));

const due = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [row] = yield* dates(sql`SELECT coalesce(completed, began) AS since FROM pakshi_backups`);
  return row ? row.since + delay : Infinity;
});

export const overdue = Effect.gen(function* () {
  const at = yield* due;
  return at <= (yield* Clock.currentTimeMillis) ? at : null;
});

export const backupsModule: Module<Bindings | Database | Jobs> = {
  id: "backups",
  migrations: [["CREATE TABLE pakshi_backups (began INTEGER NOT NULL, completed INTEGER) STRICT"]],
  prepare: () =>
    Effect.gen(function* () {
      if ((yield* Bindings).SIMULATED) return;
      const { sql } = yield* Database;
      yield* sql`INSERT INTO pakshi_backups SELECT ${yield* Clock.currentTimeMillis},NULL WHERE NOT EXISTS (SELECT 1 FROM pakshi_backups)`;
    }).pipe(Effect.orDie),
  backup: {
    afterwards: [
      "UPDATE pakshi_backups SET completed = NULL, began = CAST(unixepoch('subsec')*1000 AS INTEGER)",
    ],
  },
  work: [
    doing(start, () =>
      Effect.gen(function* () {
        const { BACKUPS, SIMULATED } = yield* Bindings;
        if (SIMULATED) return;
        const deadline = yield* due;
        if (deadline > (yield* Clock.currentTimeMillis)) yield* tellAt(deadline);
        if (!BACKUPS) return yield* Effect.die(new Error("The Runtime has no BACKUPS binding."));
        yield* Effect.promise(() => BACKUPS.create());
      }),
    ),
  ],
  schedules: (site) => [nightly(start, site)],
  explainJob: () => ({
    needs: "settings.edit",
    title: forStaff.said("backupStart"),
    advice: forStaff.said("backupAdvice"),
  }),
  attention: Effect.map(overdue, (at) =>
    at === null
      ? []
      : [
          {
            section: "problem",
            kind: "backups.overdue",
            needs: "settings.edit",
            at,
            title: forStaff.said("backupLate"),
            detail: forStaff.said("backupAdvice"),
            by: null,
            opens: null,
            count: null,
          },
        ],
  ),
};
