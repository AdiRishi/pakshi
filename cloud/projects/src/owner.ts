import { findDatabase } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { lookAt } from "./deploy/look.ts";
import { openRuntime } from "./deploy/runtime-client.ts";
import { dataName, type Project } from "./platform.ts";
import { Refused } from "./refused.ts";

/** A link with which somebody becomes an owner in the project's Studio. */
export const linkForOwner = Effect.fn("linkForOwner")(function* (project: Project, email: string) {
  const { runtime } = yield* lookAt(project);
  const database = yield* findDatabase(yield* dataName(project));
  if (!runtime || database === null)
    return yield* new Refused({ reason: "Deploy the site first. It has no Studio before that." });
  const open = yield* openRuntime(project, database);
  return yield* open(runtime, { live: true }).linkForOwner(email);
});
