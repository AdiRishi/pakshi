import { rollBack } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { waitUntilLive } from "../cloud/wait.ts";
import { isSpreading } from "../spreading.ts";
import { withSiteOrProject } from "../with-site.ts";

export const rollback = ({ release: wanted }: { readonly release: number | null }) =>
  withSiteOrProject(
    ({ name }) =>
      rollBack(name, wanted).pipe(
        Effect.map(({ release, from }) => ({
          text:
            release === from
              ? `Release ${release} is live already.`
              : `Release ${release} is live again, instead of ${from}. The data is the same as before. ${isSpreading}`,
          data: { release, from },
        })),
      ),
    Effect.fnUntraced(function* (project) {
      const { cloud, params } = project;
      const payload = { release: wanted };
      const { build, release: earlier, from } = yield* cloud.project.rollBack({ params, payload });
      const { release } = yield* waitUntilLive(project, build);
      return {
        text:
          release === earlier
            ? `Release ${release} is live.`
            : `What was release ${earlier} is live again, now as release ${release} and instead of ${from}. The data is the same as before.`,
        data: { release, earlier, from },
      };
    }),
  );
