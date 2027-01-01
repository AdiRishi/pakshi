import { day } from "@repo/definition/time";
import { job } from "@repo/module/contract";
import { tellAt } from "@repo/module/host";
import { type Jobs, Database, doing, type Module, nightly, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { modeOf, Bindings } from "../bindings.ts";
import { forStaff } from "../texts/staff/index.ts";

const start = job("backups.copy", {});
const delay = 2 * day;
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
  migrations: [
    [
      "CREATE TABLE pakshi_backups (began INTEGER NOT NULL, completed INTEGER,missing_since INTEGER,source TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))) STRICT",
    ],
  ],
  prepare: () =>
    Effect.gen(function* () {
      if (modeOf(yield* Bindings) !== "live") return;
      const { sql } = yield* Database;
      yield* sql`INSERT INTO pakshi_backups (began,completed) SELECT ${yield* Clock.currentTimeMillis},NULL WHERE NOT EXISTS (SELECT 1 FROM pakshi_backups)`;
    }).pipe(Effect.orDie),
  backup: {
    withoutKey: ["UPDATE pakshi_backups SET source=lower(hex(randomblob(16)))"],
    afterwards: [
      "UPDATE pakshi_backups SET completed = NULL,missing_since=NULL, began = CAST(unixepoch('subsec')*1000 AS INTEGER)",
    ],
  },
  work: [
    doing(start, () =>
      Effect.gen(function* () {
        const bound = yield* Bindings;
        if (modeOf(bound) !== "live") return;
        const { BACKUPS } = bound;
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
  attention: Effect.gen(function* () {
    const { sql } = yield* Database;
    const [missing] = yield* dates(
      sql`SELECT missing_since AS since FROM pakshi_backups WHERE missing_since IS NOT NULL`,
    );
    const at = yield* overdue;
    const problem = {
      section: "problem",
      needs: "settings.edit",
      by: null,
      opens: null,
      count: null,
    } as const;
    return [
      ...(at === null
        ? []
        : [
            {
              ...problem,
              kind: "backups.overdue",
              at,
              title: forStaff.said("backupLate"),
              detail: forStaff.said("backupAdvice"),
            },
          ]),
      ...(missing
        ? [
            {
              ...problem,
              kind: "backups.missing",
              at: missing.since,
              title: forStaff.said("backupMissing"),
              detail: forStaff.said("backupFiles"),
            },
          ]
        : []),
    ];
  }),
};
