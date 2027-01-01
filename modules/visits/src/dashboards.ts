import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { dashboard, type reports } from "./questions.ts";
import { Traffic } from "./traffic.ts";

export const tables = [
  `CREATE TABLE visits_dashboards (
    id TEXT PRIMARY KEY, revision INTEGER NOT NULL, dashboard TEXT NOT NULL) STRICT`,
] as const;

const saved = rowsOf(
  Schema.Struct({
    id: Schema.String,
    revision: Schema.Int,
    dashboard: Schema.fromJsonString(dashboard),
  }),
);

const dashboards = Effect.fn("visits.dashboards")(function* () {
  const { analytics } = (yield* Call).release.definition;
  const { sql } = yield* Database;
  return {
    saved: yield* saved(sql`SELECT id, revision, dashboard FROM visits_dashboards ORDER BY rowid`),
    events: analytics?.events ?? {},
    identity: analytics?.identity === "consent",
  };
});

const save = Effect.fn("visits.save_dashboard")(function* ({
  dashboard: value,
  replace,
}: typeof reports.save_dashboard.input.Type) {
  const { sql } = yield* Database;
  const data = JSON.stringify(value);
  if (replace) {
    const [updated] =
      yield* saved(sql`UPDATE visits_dashboards SET revision = revision + 1, dashboard = ${data}
      WHERE id = ${replace.id} AND revision = ${replace.revision} RETURNING id, revision, dashboard`);
    return updated ?? "changed";
  }
  const [created] = yield* saved(sql`INSERT INTO visits_dashboards (id, revision, dashboard)
    SELECT ${crypto.randomUUID()}, 1, ${data} WHERE (SELECT count(*) FROM visits_dashboards) < 20
    RETURNING id, revision, dashboard`);
  return created ?? "full";
});

const remove = Effect.fn("visits.delete_dashboard")(function* ({
  id,
  revision,
}: typeof reports.delete_dashboard.input.Type) {
  const { sql } = yield* Database;
  const deleted =
    yield* sql`DELETE FROM visits_dashboards WHERE id = ${id} AND revision = ${revision} RETURNING id`;
  return deleted.length > 0;
});

const explore = Effect.fn("visits.explore")(function* ({
  query,
}: typeof reports.explore.input.Type) {
  const { analytics, timeZone } = (yield* Call).release.definition;
  return yield* (yield* Traffic).explore(
    query,
    timeZone,
    analytics?.identity === "consent",
    yield* Clock.currentTimeMillis,
  );
});

export const handlers = { dashboards, save_dashboard: save, delete_dashboard: remove, explore };
