import { restoreSite } from "@repo/deploy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { buildSite } from "../build.ts";
import { readRuntime } from "../runtime.ts";
import { withSite } from "../with-site.ts";
import { waitingWorkflows } from "../workflows.ts";

export const restore = ({ folder }: { readonly folder: string }) =>
  withSite(
    Effect.fnUntraced(function* ({ name }) {
      const runtime = yield* readRuntime;
      const build = yield* buildSite({ again: true });
      const { address, release, takenAt, missingSecrets, workflows } = yield* restoreSite(
        { name, build, runtime },
        folder,
      );
      const at = DateTime.formatIso(DateTime.makeUnsafe(takenAt));
      const commands = missingSecrets.map((secret) => `pakshi secret set ${secret}`);
      return {
        text: [
          `${address} has the records and files from ${at}.`,
          "Everybody has to sign in again. Staff keep their passwords and set up their authenticator apps again.",
          ...waitingWorkflows(workflows),
          ...(commands.length
            ? [`Now set the secrets that the site had:\n${commands.join("\n")}`]
            : []),
        ].join("\n"),
        data: { address, release, takenAt: at, missingSecrets },
      };
    }),
  );
