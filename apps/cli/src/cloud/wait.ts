import { NotNow, type ProjectStatus, Refused } from "@repo/cloud-contract";
import { report } from "@repo/deploy";
import type { KnownError } from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import type { CloudProject } from "./site.ts";

type Revision = Pick<NonNullable<ProjectStatus["live"]>, "build" | "commit">;

export const matchesRevision = (actual: Revision, expected: Revision) =>
  actual.build === expected.build && actual.commit === expected.commit;

/**
 * Shows what happens to a project until nothing does any more, and says how it is then. With a
 * build, it also ends once that is refused: the project can still go back to what was live, and
 * nobody has to wait for that.
 */
export const waitUntilDone = Effect.fnUntraced(
  function* ({ cloud, params }: CloudProject, expected?: Revision) {
    let shown = "";
    for (;;) {
      const status = yield* cloud.project.status({ params });
      if (expected && status.refused && matchesRevision(status.refused, expected))
        return yield* new Refused(status.refused);
      if (status.working === null) return status;
      if (status.working !== shown) yield* report(status.working);
      shown = status.working;
      yield* Effect.sleep("1 second");
    }
  },
  Effect.timeoutOrElse({
    duration: "15 minutes",
    orElse: () =>
      Effect.fail(
        new NotNow({
          reason:
            "This takes longer than it should. Pakshi Cloud goes on by itself, and `npx pakshi status` shows how far it is.",
        }),
      ),
  }),
);

/** The same for a build that has to be live then. */
export const waitUntilLive = Effect.fnUntraced(function* (
  project: CloudProject,
  expected: Revision,
) {
  const status = yield* waitUntilDone(project, expected);
  const { live, takenOffline } = status;
  if (takenOffline || !live || !matchesRevision(live, expected))
    return yield* new Refused({
      reason:
        !takenOffline && live?.build === expected.build
          ? `Release ${live.release} has the same build but a different source revision. Check \`npx pakshi status --json\` before trying again.`
          : `Something else was wanted for ${project.name} while this command waited. \`npx pakshi status\` shows what is live.`,
    });
  return { ...status, release: live.release };
});

/** Asks again each minute while Pakshi Cloud has too much to do, in the middle of longer work. */
export const patiently = <A, E extends KnownError, R>(call: Effect.Effect<A, E, R>) =>
  call.pipe(
    Effect.tapError(
      Effect.fnUntraced(function* (error) {
        if (error._tag === "NotNow")
          yield* report(`${error.message} This command does that by itself`);
      }),
    ),
    Effect.retry({
      while: ({ _tag }) => _tag === "NotNow",
      schedule: Schedule.spaced("1 minute").pipe(Schedule.upTo({ duration: "15 minutes" })),
    }),
  );
