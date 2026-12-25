import * as Effect from "effect/Effect";

import { holding } from "../lease.ts";
import { Later } from "../outcome.ts";
import type { Project } from "../platform.ts";
import { bringOnline } from "./bring-online.ts";
import { lookAt } from "./look.ts";
import { type Step, stepsFor, type Wanted } from "./step.ts";
import { deleteProject, takeOffline } from "./take-away.ts";

const bring = Effect.fnUntraced(function* (project: Project, want: Wanted, step: Step) {
  const found = yield* lookAt(project);
  switch (want.state) {
    case "online":
      return yield* bringOnline(project, want, step, found);
    case "offline":
      yield* takeOffline(project, step, found);
      break;
    case "deleted":
      yield* deleteProject(project, step);
  }
  return { release: null };
});

/**
 * Makes Cloudflare have what is wanted for a project, and gives the number of the release, or `null`
 * for a site that isn't online. It asks for what is wanted before each step, and `null` means that
 * this run isn't the one that works on the project any more. It can stop anywhere and run again at
 * any time. A failure is one of the platform, and not of the build.
 */
export const converge = Effect.fn("converge")(function* (
  project: Project,
  askWanted: Effect.Effect<Wanted | null>,
) {
  const work = Effect.gen(function* () {
    for (;;) {
      const want = yield* askWanted;
      if (want === null) return yield* new Later({ reason: "Another run works on this project." });
      const done = yield* bring(project, want, stepsFor(want, askWanted)).pipe(
        // It starts from the beginning with what is wanted now.
        Effect.catchTag("WantsOther", () => Effect.succeed(null)),
      );
      if (done) return done;
    }
  });
  return yield* holding(project, work);
});
