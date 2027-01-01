import { backUp, openToBackUp, type KnownError, type SiteToBackUp } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { openProjectToBackUp } from "../cloud/backup.ts";
import type { Answer } from "../output.ts";
import { missingFiles } from "../restore-source.ts";
import { withSiteOrProject } from "../with-site.ts";
import { waitingWorkflows } from "../workflows.ts";

interface Input {
  readonly folder: string;
  readonly night: string | null;
}

const copy = Effect.fnUntraced(function* <E extends KnownError, R, CopyE extends KnownError, CopyR>(
  site: SiteToBackUp<E, R, CopyE, CopyR>,
  { folder, night }: Input,
) {
  const { site: name } = site.from;
  const { takenAt, files, missing, erasedFiles, secrets, workflows } = yield* backUp(
    site,
    folder,
    night,
  );
  const at = new Date(takenAt).toISOString();
  const names = [...secrets.site, ...secrets.runtime];
  return {
    text: [
      `${folder} has the records of ${name} as they were at ${at}, and ${files} files.`,
      "Keep it secret. It has the names, messages and passwords (as hashes) of real people, and it isn't encrypted. Never commit it.",
      "It doesn't have the site's code, or the values of its secrets.",
      ...missingFiles({ missing, erasedFiles }),
      ...waitingWorkflows(workflows),
      ...(names.length ? [`Keep these somewhere else: ${names.join(", ")}.`] : []),
    ].join("\n"),
    data: {
      folder,
      takenAt: at,
      files,
      missing,
      erasedFiles,
      secrets: names,
      workflowsWithoutRuns: workflows,
    },
  } satisfies Answer;
});

export const backup = (input: Input) =>
  withSiteOrProject(
    ({ name }) => Effect.flatMap(openToBackUp(name), (site) => copy(site, input)),
    (project) => Effect.flatMap(openProjectToBackUp(project), (site) => copy(site, input)),
  );
