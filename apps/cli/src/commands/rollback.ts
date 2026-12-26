import { rollBack } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { waitUntilLive } from "../cloud/wait.ts";
import { isSpreading } from "../spreading.ts";
import { withSiteOrProject } from "../with-site.ts";

export const rollback = ({ release: wanted }: { readonly release: number | null }) =>
  withSiteOrProject(
    ({ name }) =>
      rollBack(name, wanted).pipe(
        Effect.map(({ release, from, keepsModules }) => ({
          text:
            release === from
              ? `Release ${release} is live already.`
              : [
                  `Release ${release} is live again, instead of ${from}. The data is the same as before. ${isSpreading}`,
                  ...(keepsModules
                    ? [
                        `The modules by other authors are still those of release ${from}, because they work in Pakshi's Runtime. If one of them is broken, deploy the site with an earlier version of it.`,
                      ]
                    : []),
                ].join("\n\n"),
          data: { release, from, keepsModules },
        })),
      ),
    Effect.fnUntraced(function* (project) {
      const { cloud, name, params } = project;
      const payload = { release: wanted };
      const {
        build,
        release: earlier,
        from,
        hasSource,
      } = yield* cloud.project.rollBack({ params, payload });
      const { release } = yield* waitUntilLive(project, build);
      const live =
        release === earlier
          ? `Release ${release} is live.`
          : `What was release ${earlier} is live again, now as release ${release} and instead of ${from}. The data is the same as before. ${isSpreading}`;
      const source = hasSource
        ? `This folder still has the newer source. \`npx pakshi pull ${name} ../${name}-${release} --release ${release}\` gets the one that is live now.`
        : `This folder still has the newer source, and Pakshi Cloud has none of the release that is live now.`;
      return {
        text: `${live}\n\n${source}`,
        data: { release, earlier, from, hasSource },
      };
    }),
  );
