import * as Effect from "effect/Effect";

import { openLive } from "./live-runtime.ts";
import { Refused } from "./outcome.ts";
import type { Project } from "./platform.ts";
import { listSecrets } from "./secrets.ts";

/**
 * What a command has to know before it copies a project. This changes nothing. The data itself goes
 * between the command and the project's Runtime, with what `openDoor` gives.
 */
export const planBackup = Effect.fn("planBackup")(function* (project: Project) {
  const { site } = yield* openLive(project);
  if (!site)
    return yield* new Refused({ reason: `${project.name} isn't online, so it can't be copied.` });
  return {
    release: site.release,
    /** Only their names. */
    secrets: yield* listSecrets(project),
  };
});
