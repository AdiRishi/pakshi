import { failuresIn, type LogOfSite, type PermissionMissing, requestIn } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { scriptsOf } from "./deploy/look.ts";
import { ProjectRefused } from "./outcome.ts";
import type { Project } from "./platform.ts";

/** A release that no visitor gets yet has the site's name too, and is in a namespace of its own. */
const logOf = (project: Project) =>
  Effect.map(scriptsOf(project), ({ site, runtime }): LogOfSite => ({
    site: site.name,
    runtime: runtime.name,
    namespaces: [site.namespace, runtime.namespace],
  }));

/** Everything else works without this permission, so only whoever wants to read a log hears of it. */
const mayNotRead = ({ permission }: PermissionMissing) =>
  new ProjectRefused({
    reason: `Pakshi Cloud can't read the logs yet. An administrator has to give its Cloudflare token the permission "${permission}".`,
  });

/** The last failures of a project, the newest first. */
export const findFailures = Effect.fn("findFailures")(
  function* (project: Project, most: number) {
    return yield* failuresIn(yield* logOf(project), most);
  },
  Effect.catchTag("PermissionMissing", (error) => Effect.fail(mayNotRead(error))),
);

/** All lines of one request or one job of a project, the first one first. */
export const findRequest = Effect.fn("findRequest")(
  function* (project: Project, request: string) {
    return { lines: yield* requestIn(yield* logOf(project), request) };
  },
  Effect.catchTag("PermissionMissing", (error) => Effect.fail(mayNotRead(error))),
);
