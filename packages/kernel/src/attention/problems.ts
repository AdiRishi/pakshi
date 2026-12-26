import type { Permission } from "@repo/definition";
import type { Said } from "@repo/definition/texts";
import type { Module } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";
import { findFailedJobs } from "./failed-jobs.ts";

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
        found.flatMap(({ section, kind = id, needs, title, detail = "", at }): Problem[] =>
          section === "problem" && at !== null ? [{ kind, needs, title, detail, at }] : [],
        ),
      ),
    { concurrency: "unbounded" },
  );
  const failed = yield* findFailedJobs(modules, { onlyGivenUp: true });
  const jobs = failed.flatMap(({ shown, kind, often, at, says, canRunAgain, isQuiet }): Problem[] =>
    isQuiet
      ? []
      : [
          {
            kind,
            needs: shown.needs,
            title: shown.title,
            detail: [
              often,
              says ?? "",
              forStaff.said(canRunAgain ? "problems.again" : "problems.never"),
            ].filter(Boolean),
            at,
          },
        ],
  );
  return [...jobs, ...others.flat()].toSorted((one, other) => other.at - one.at);
});

/**
 * The jobs that Pakshi has given up, for whoever deploys the site. Not everybody who may do that is on
 * the staff, and what a job was about can have the name of a visitor in it. So this only says which.
 */
export const listGivenUp = <Services>(modules: readonly Module<Services>[]) =>
  Effect.map(findFailedJobs(modules, { onlyGivenUp: true }), (all) =>
    all.map(({ kind, count, since, at, request }) => ({ what: kind, count, since, at, request })),
  );
