import { backUp, planBackup, Progress } from "@repo/deploy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { confirmWith } from "../confirm.ts";
import { withSite } from "../with-site.ts";
import { waitingWorkflows } from "../workflows.ts";

export const backup = ({
  folder,
  confirm,
}: {
  readonly folder: string;
  readonly confirm: string | null;
}) =>
  withSite(
    Effect.fnUntraced(function* ({ name }) {
      const plan = yield* planBackup(name);
      const size = `${(plan.bytes / 1_000_000).toFixed(1)} MB`;
      if (plan.showsErrors)
        yield* confirmWith(confirm, {
          site: name,
          command: `pakshi backup ${folder}`,
          what: `stop ${name} for about ${plan.seconds} seconds, while Cloudflare exports its database of ${size}. Visitors and staff will see errors, so choose a quiet hour`,
        });
      else
        yield* (yield* Progress)(
          `The database has ${size}. While Cloudflare exports it, visitors and staff wait for up to ${plan.seconds} seconds`,
        );
      const { takenAt, files, missingFiles, secrets, workflows } = yield* backUp(plan, folder);
      const at = DateTime.formatIso(DateTime.makeUnsafe(takenAt));
      const names = [...secrets.site, ...secrets.runtime];
      return {
        text: [
          `${folder} has the records of ${name} as they were at ${at}, and ${files} files.`,
          "Keep it secret. It has the names, messages and passwords (as hashes) of real people, and it isn't encrypted. Never commit it.",
          "It doesn't have the site's code, or the values of its secrets.",
          ...waitingWorkflows(workflows),
          ...(names.length ? [`Keep these somewhere else: ${names.join(", ")}.`] : []),
          ...(missingFiles.length
            ? [`The site itself has lost ${missingFiles.length} files that its records name.`]
            : []),
        ].join("\n"),
        data: { folder, takenAt: at, files, missingFiles, secrets: names },
      };
    }),
  );
