import * as Effect from "effect/Effect";

import { holding } from "../lease.ts";
import { Later } from "../outcome.ts";
import type { Project } from "../platform.ts";
import { bringOnline } from "./bring-online.ts";
import { isOutdated } from "./is-outdated.ts";
import { lookAt, scriptsOf } from "./look.ts";
import { openForRestore } from "./open-for-restore.ts";
import { uploadPlaceholder } from "./placeholder.ts";
import { type Step, stepsFor, type Wanted } from "./step.ts";
import { deleteProject, takeOffline } from "./take-away.ts";

const bring = Effect.fnUntraced(function* (project: Project, want: Wanted, step: Step) {
  const found = yield* lookAt(project);
  if (yield* isOutdated(project, want, found)) return { state: "outdated", release: null } as const;
  const { mark } = found;
  // Somebody has brought the project back, which has to stay true if it can't go online.
  if (mark?.goesAt !== undefined && (want.state === "online" || want.state === "restoring")) {
    const { goesAt: _, project: _id, ...rest } = mark;
    const { site } = yield* scriptsOf(project);
    yield* step("Keeping the data", uploadPlaceholder(project, site, rest));
  }
  switch (want.state) {
    case "online":
      return yield* bringOnline(project, want, step, found);
    case "restoring":
      yield* openForRestore(project, want, step, found);
      return { state: "restoring", release: null } as const;
    case "offline":
      yield* takeOffline(project, want, step, found);
      return { state: "offline", release: null } as const;
    case "deleted": {
      const webhooks = yield* deleteProject(project, step, found);
      return { state: "deleted", release: null, webhooks } as const;
    }
  }
});

/**
 * Makes Cloudflare have what is wanted for a project, and says what that is by now. It asks for what
 * is wanted before each step, and `null` means that this run isn't the one that works on the project
 * any more. It changes nothing for a record that is older than Cloudflare. It can stop anywhere and run again at any time. A failure is one of the platform, and not
 * of the build.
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
