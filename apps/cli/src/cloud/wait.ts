import { NotNow, Refused } from "@repo/cloud-contract";
import { Progress } from "@repo/deploy";
import * as Effect from "effect/Effect";

import type { CloudProject } from "./site.ts";

/** Shows what happens to a project until nothing does any more, and fails if the build isn't live then. */
export const waitUntilLive = Effect.fnUntraced(
  function* ({ name, cloud, params }: CloudProject, build: string) {
    const report = yield* Progress;
    let shown = "";
    for (;;) {
      const { working, live, refused, suspended, address, studio } = yield* cloud.project.status({
        params,
      });
      // It can still go back to what was live, and nobody has to wait for that.
      if (refused?.build === build) return yield* new Refused(refused);
      if (working === null) {
        if (suspended || live?.build !== build)
          return yield* new Refused({
            reason: `Something else was wanted for ${name} while this command waited. \`npx pakshi status\` shows what is live.`,
          });
        return { address, studio, release: live.release };
      }
      if (working !== shown) yield* report(working);
      shown = working;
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
