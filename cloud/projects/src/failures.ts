import { failuresIn, type LogOfSite, requestIn } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { scriptsOf } from "./deploy/look.ts";
import { refuseForToken } from "./outcome.ts";
import type { Project } from "./platform.ts";

/** A release that no visitor gets yet has the site's name too, and is in a namespace of its own. */
const logOf = (project: Project) =>
  Effect.map(scriptsOf(project), ({ site, runtime }): LogOfSite => ({
    site: site.name,
    runtime: runtime.name,
    namespaces: [site.namespace, runtime.namespace],
  }));

/** Everything else works without the permission for logs, so only whoever reads one hears of it. */
const tokenProblems = ["PermissionMissing", "SignInNeeded"] as const;

/** The last failures of a project, the newest first. */
export const findFailures = Effect.fn("findFailures")(
  function* (project: Project, most: number) {
    return yield* failuresIn(yield* logOf(project), most);
  },
  Effect.catchTag(tokenProblems, refuseForToken),
);

/** All lines of one request or one job of a project, the first one first. */
export const findRequest = Effect.fn("findRequest")(
  function* (project: Project, request: string) {
    return { lines: yield* requestIn(yield* logOf(project), request) };
  },
  Effect.catchTag(tokenProblems, refuseForToken),
);
