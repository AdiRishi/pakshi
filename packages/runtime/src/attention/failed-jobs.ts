import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Database } from "../database/database.ts";
import type { Module } from "../module.ts";
import type { FailedWork, Noticed } from "./attention.ts";

const Failed = Schema.Struct({
  name: Schema.String,
  payload: Schema.fromJsonString(Schema.Json),
  status: Schema.Literals(["retrying", "failed"]),
  failed_at: Schema.Int,
});

/** For a job that only whoever built the site can make sense of. */
const unknown: FailedWork = {
  area: "settings",
  title: "Something that Pakshi does by itself failed",
  advice: "If it stays here, tell whoever looks after the site.",
};

/** The jobs that failed in the last 30 days and haven't succeeded since. */
export const failedJobs = <Services>(modules: readonly Module<Services>[]) =>
  Effect.gen(function* () {
    const { sql } = yield* Database;
    const read = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Failed,
      execute: () => sql`SELECT name, payload, status, failed_at FROM pakshi_jobs_failed
        ORDER BY failed_at DESC LIMIT 20`,
    });
    const rows = yield* read().pipe(Effect.catchTag("SchemaError", Effect.die));
    return rows.map(({ name, payload, status, failed_at }): Noticed => {
      const owner = modules.find(({ jobs }) => jobs?.requests.has(name));
      const { area, title, advice } = owner?.explainJob?.(name, payload) ?? unknown;
      const next = status === "retrying" ? "Pakshi is still trying." : "Pakshi has stopped trying.";
      return {
        area,
        section: "problem",
        title,
        detail: advice === undefined ? next : `${next} ${advice}`,
        count: null,
        at: failed_at,
        by: null,
        opens: null,
      };
    });
  });
