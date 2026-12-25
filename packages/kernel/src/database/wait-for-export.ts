import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { exportWaitSeconds } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

/** D1 refuses every query while it exports the database. None has run, so asking again is safe. */
const ask = <A>(query: () => Promise<A>) =>
  Effect.tryPromise(query).pipe(
    Effect.retry({
      while: ({ cause }) => String(cause).includes("Currently processing a long-running export"),
      schedule: Schedule.spaced("1 second"),
      times: exportWaitSeconds,
    }),
    // Whoever asked knows D1's own errors.
    Effect.catch(({ cause }) => Effect.die(cause)),
    Effect.runPromise,
  );

/** A batch takes only D1's own statements, so this changes the statement instead of wrapping it. */
const waiting = (statement: D1PreparedStatement): D1PreparedStatement => {
  const bind = statement.bind.bind(statement);
  const all = statement.all.bind(statement);
  return Object.assign(statement, {
    bind: (...values: readonly unknown[]) => waiting(bind(...values)),
    all: <Row>() => ask(() => all<Row>()),
  });
};

/**
 * Makes visitors and staff wait while D1 exports the database for a backup, where they would see an
 * error. Effect and Better Auth send all of their queries with `all` and `batch`.
 */
export const waitForExport = (db: D1Database) =>
  // SAFETY: Better Auth knows a D1 database by these three methods, and nothing uses the others.
  ({
    // Cloudflare checks a Worker without its bindings, so nothing may read `db` before a call.
    prepare: (query) => waiting(db.prepare(query)),
    batch: (statements) => ask(() => db.batch(statements)),
    exec: (query) => db.exec(query),
  }) as D1Database;
