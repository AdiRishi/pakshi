import type { Permission } from "@repo/definition";
import type { Said } from "@repo/definition/texts";
import { Database, type Module, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { findFailedJobs, jobKind } from "./failed-jobs.ts";

export interface Problem {
  /** Staff hear of each kind once a day at most. */
  readonly kind: string;
  readonly needs: Permission;
  readonly title: Said;
  /** Why, and what somebody can do about it, for an email. */
  readonly detail: Said;
  readonly at: number;
}

/**
 * What has gone wrong and won't come right by itself, the latest first. A problem without a time is
 * a setting that somebody still has to choose, so it is no news.
 */
export const findProblems = Effect.fnUntraced(function* <Services>(
  modules: readonly Module<Services>[],
) {
  const others = yield* Effect.forEach(
    modules,
    ({ id, attention }) =>
      Effect.map(attention ?? Effect.succeed([]), (found) =>
        // The mailing list has site permissions only. Directory assignments belong to one reader.
        found.flatMap(
          ({ section, directory, kind = id, needs, title, detail = "", at }): Problem[] =>
            section === "problem" && directory === undefined && at !== null
              ? [{ kind, needs, title, detail, at }]
              : [],
        ),
      ),
    { concurrency: "unbounded" },
  );
  const failed = yield* findFailedJobs(modules, "email");
  const jobs = failed.map(({ shown, kind, emailDetail, at }): Problem => ({
    kind,
    needs: shown.needs,
    title: shown.title,
    detail: emailDetail,
    at,
  }));
  return [...jobs, ...others.flat()].toSorted((one, other) => other.at - one.at);
});

const readSummary = rowsOf(
  Schema.Struct({
    what: Schema.String,
    count: Schema.Int,
    since: Schema.Int,
    at: Schema.Int,
    request: Schema.NullOr(Schema.String),
  }),
);

/** A deployer need not be on staff. Never send the payload or the reason for a failure. */
export const listGivenUp = Effect.gen(function* () {
  const { sql } = yield* Database;
  return yield* readSummary(sql`WITH failures AS (
      SELECT ${jobKind(sql)} AS what, failed_at AS at, request, id
      FROM pakshi_jobs_failed WHERE status <> 'retrying'
    ), ranked AS (
      SELECT what, at, request, row_number() OVER same AS position,
        count(*) OVER same AS count, min(at) OVER same AS since
      FROM failures WINDOW same AS (PARTITION BY what ORDER BY at DESC, id DESC
        ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
    )
    SELECT what, count, since, at, request FROM ranked WHERE position = 1 ORDER BY at DESC, what`);
});
