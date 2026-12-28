import { restoreSite, setCommands } from "@repo/deploy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { buildSite } from "../build.ts";
import { restoreOnCloud } from "../cloud/restore.ts";
import { missingFiles, readRestoreSource } from "../restore-source.ts";
import { readRuntime } from "../runtime.ts";
import { withSiteOrProject } from "../with-site.ts";
import { waitingWorkflows } from "../workflows.ts";

export const restore = ({ folder }: { readonly folder: string }) =>
  withSiteOrProject(
    Effect.fnUntraced(function* ({ name, visitors = null, services = {}, visitsWorker = null }) {
      const runtime = yield* readRuntime;
      const build = yield* buildSite({ again: true });
      const restored = yield* restoreSite(
        { name, visitors, build, runtime, services, visitsWorker },
        folder,
        readRestoreSource,
      );
      return { ...restored, sourceProblem: null };
    }),
    (project) => restoreOnCloud(project, buildSite({ again: true }), folder),
  ).pipe(
    Effect.map(
      ({
        address,
        release,
        takenAt,
        missingSecrets,
        workflows,
        erasedFiles,
        missing,
        sourceProblem,
      }) => {
        const at = DateTime.formatIso(DateTime.makeUnsafe(takenAt));
        return {
          text: [
            `${address} has the records and files from ${at}.`,
            "Everybody has to sign in again. Staff keep their passwords and set up their authenticator apps again.",
            ...missingFiles({ erasedFiles, missing }),
            ...waitingWorkflows(workflows),
            ...(missingSecrets.length
              ? [`Now set the secrets that the site had:\n${setCommands(missingSecrets)}`]
              : []),
            ...(sourceProblem === null
              ? []
              : [`Pakshi Cloud has no copy of the site's source. ${sourceProblem}`]),
          ].join("\n"),
          data: {
            address,
            release,
            takenAt: at,
            missingSecrets,
            erasedFiles,
            missing,
            sourceProblem,
          },
        };
      },
    ),
  );
