import {
  backUp,
  openToBackUp,
  pauseOf,
  Progress,
  type KnownError,
  type SiteToBackUp,
} from "@repo/deploy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { openProjectToBackUp } from "../cloud/backup.ts";
import { confirmWith } from "../confirm.ts";
import type { Answer } from "../output.ts";
import { withSiteOrProject } from "../with-site.ts";
import { waitingWorkflows } from "../workflows.ts";

interface Input {
  readonly folder: string;
  readonly confirm: string | null;
}

const copy = Effect.fnUntraced(function* <E extends KnownError, R>(
  site: SiteToBackUp<E, R>,
  { folder, confirm }: Input,
) {
  const { site: name } = site.from;
  const size = `${(site.bytes / 1_000_000).toFixed(1)} MB`;
  const { seconds, showsErrors } = pauseOf(site);
  if (showsErrors)
    yield* confirmWith(confirm, {
      site: name,
      command: `npx pakshi backup ${folder}`,
      what: `stop ${name} for about ${seconds} seconds, while Cloudflare exports its database of ${size}. Visitors and staff will see errors, so choose a quiet hour`,
    });
  else
    yield* (yield* Progress)(
      `The database has ${size}. While Cloudflare exports it, visitors and staff wait for up to ${seconds} seconds`,
    );
  const { takenAt, files, missingFiles, secrets, workflows } = yield* backUp(site, folder);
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
  } satisfies Answer;
});

export const backup = (input: Input) =>
  withSiteOrProject(
    ({ name }) => Effect.flatMap(openToBackUp(name), (site) => copy(site, input)),
    (project) => Effect.flatMap(openProjectToBackUp(project), (site) => copy(site, input)),
  );
