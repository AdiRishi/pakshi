import { NotNow, Refused } from "@repo/cloud-contract";
import { Progress } from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import type { KnownError } from "../output.ts";
import type { CloudProject } from "./site.ts";

/**
 * Shows what happens to a project until nothing does any more, and says how it is then. With a
 * build, it also ends once that is refused: the project can still go back to what was live, and
 * nobody has to wait for that.
 */
export const waitUntilDone = Effect.fnUntraced(
  function* ({ cloud, params }: CloudProject, build: string | null = null) {
    const report = yield* Progress;
    let shown = "";
    for (;;) {
      const status = yield* cloud.project.status({ params });
      if (status.working === null || (build !== null && status.refused?.build === build))
        return status;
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
export const waitUntilLive = Effect.fnUntraced(function* (project: CloudProject, build: string) {
  const status = yield* waitUntilDone(project, build);
  const { live, refused, suspended } = status;
  if (refused?.build === build) return yield* new Refused(refused);
  if (suspended || live?.build !== build)
    return yield* new Refused({
      reason: `Something else was wanted for ${project.name} while this command waited. \`npx pakshi status\` shows what is live.`,
    });
  return { ...status, release: live.release };
});

/** Asks again each minute while Pakshi Cloud has too much to do, in the middle of longer work. */
export const patiently = <A, E extends KnownError, R>(call: Effect.Effect<A, E, R>) =>
  call.pipe(
    Effect.tapError(
      Effect.fnUntraced(function* (error) {
        if (error._tag === "NotNow")
          yield* (yield* Progress)(`${error.message} This command does that by itself`);
      }),
    ),
    Effect.retry({
      while: ({ _tag }) => _tag === "NotNow",
      schedule: Schedule.spaced("1 minute").pipe(Schedule.upTo({ duration: "15 minutes" })),
    }),
  );
