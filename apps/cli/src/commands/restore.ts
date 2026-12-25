import { restoreSite, setCommands } from "@repo/deploy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { buildSite } from "../build.ts";
import { restoreOnCloud } from "../cloud/restore.ts";
import { readRuntime } from "../runtime.ts";
import { withSiteOrProject } from "../with-site.ts";
import { waitingWorkflows } from "../workflows.ts";

export const restore = ({ folder }: { readonly folder: string }) =>
  withSiteOrProject(
    Effect.fnUntraced(function* ({ name }) {
      const runtime = yield* readRuntime;
      const build = yield* buildSite({ again: true });
      return yield* restoreSite({ name, build, runtime }, folder);
    }),
    (project) => restoreOnCloud(project, buildSite({ again: true }), folder),
  ).pipe(
    Effect.map(({ address, release, takenAt, missingSecrets, workflows }) => {
      const at = DateTime.formatIso(DateTime.makeUnsafe(takenAt));
      return {
        text: [
          `${address} has the records and files from ${at}.`,
          "Everybody has to sign in again. Staff keep their passwords and set up their authenticator apps again.",
          ...waitingWorkflows(workflows),
          ...(missingSecrets.length
            ? [`Now set the secrets that the site had:\n${setCommands(missingSecrets)}`]
            : []),
        ].join("\n"),
        data: { address, release, takenAt: at, missingSecrets },
      };
    }),
  );
