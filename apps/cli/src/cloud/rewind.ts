import { Refused } from "@repo/cloud-contract";
import * as Effect from "effect/Effect";

import type { CloudProject } from "./site.ts";
import { waitUntilDone } from "./wait.ts";

/** Takes the records of a project back, and gives the moment that brings today's again. */
export const rewindOnCloud = Effect.fnUntraced(function* (project: CloudProject, to: Date) {
  const { cloud, params, name } = project;
  yield* cloud.data.rewind({ params, payload: { to } });
  const { rewind } = yield* waitUntilDone(project);
  if (rewind?.undo) return rewind.undo;
  return yield* new Refused({
    reason: `The records of ${name} are as they were before. ${rewind?.problem ?? "Something else was wanted for it. Run the command again."}`,
  });
});
