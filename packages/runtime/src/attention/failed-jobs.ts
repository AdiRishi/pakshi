import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Call } from "../calls/call.ts";
import { Database } from "../database/database.ts";
import { Jobs } from "../jobs/jobs.ts";
import type { Module } from "../module.ts";
import { Refusal } from "../refusal.ts";
import type { FailedWork, Noticed } from "./attention.ts";

const Failed = Schema.Struct({
  id: Schema.String,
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

const explain = <Services>(
  modules: readonly Module<Services>[],
  { name, payload }: Pick<typeof Failed.Type, "name" | "payload">,
) => modules.find(({ jobs }) => jobs?.requests.has(name))?.explainJob?.(name, payload) ?? unknown;

/** The jobs that failed in the last 30 days and haven't succeeded since. */
export const failedJobs = <Services>(modules: readonly Module<Services>[]) =>
  Effect.gen(function* () {
    const { sql } = yield* Database;
    const read = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Failed,
      execute: () => sql`SELECT id, name, payload, status, failed_at FROM pakshi_jobs_failed
        ORDER BY failed_at DESC LIMIT 20`,
    });
    const rows = yield* read().pipe(Effect.catchTag("SchemaError", Effect.die));
    return rows.map((row): Noticed => {
      const { area, title, advice } = explain(modules, row);
      const isOver = row.status === "failed";
      const next = isOver ? "Pakshi has stopped trying." : "Pakshi is still trying.";
      return {
        area,
        section: "problem",
        title,
        detail: advice === undefined ? next : `${next} ${advice}`,
        count: null,
        at: row.failed_at,
        by: null,
        opens: null,
        ...(isOver ? { failedJob: row.id } : undefined),
      };
    });
  });

/** Fails unless Pakshi has given this job up and the member of staff who asks can see it. */
const checkGivenUp = <Services>(modules: readonly Module<Services>[], id: string) =>
  Effect.gen(function* () {
    const { sql } = yield* Database;
    const { staff } = yield* Call;
    const read = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Failed,
      execute: () => sql`SELECT id, name, payload, status, failed_at FROM pakshi_jobs_failed
        WHERE id = ${id} AND status = 'failed'`,
    });
    const [job] = yield* read().pipe(Effect.catchTag("SchemaError", Effect.die));
    if (job && staff?.areas.includes(explain(modules, job).area)) return;
    return yield* new Refusal({
      code: "not_found",
      message: "This isn't there any more. Somebody else may have tried it again.",
    });
  });

export const runAgain = <Services>(modules: readonly Module<Services>[], id: string) =>
  Effect.gen(function* () {
    yield* checkGivenUp(modules, id);
    yield* (yield* Jobs).runAgain(id);
  });

export const dismiss = <Services>(modules: readonly Module<Services>[], id: string) =>
  Effect.gen(function* () {
    yield* checkGivenUp(modules, id);
    const { sql } = yield* Database;
    yield* sql`DELETE FROM pakshi_jobs_failed WHERE id = ${id}`;
  });
