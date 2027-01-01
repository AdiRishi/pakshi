import { deployPath } from "@repo/definition/hosting";
import { openLiveRuntime } from "@repo/deploy";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { renewed } from "../cloud/runtime.ts";
import { ImportRefused } from "../importing/ask.ts";
import { importFolder, type ImportOptions } from "../importing/import-folder.ts";
import { sayNumbers } from "../importing/numbers.ts";
import { checkRunning, type Door, localDoor } from "../local-site.ts";
import type { Answer } from "../output.ts";
import { withSiteOrProject } from "../with-site.ts";

/** `npm run dev` writes the file some seconds after the pages of the site answer. */
const waitUntilRunning = checkRunning.pipe(
  Effect.catch(() =>
    Effect.andThen(
      Console.error("Waiting for the site to start on this computer ..."),
      Effect.retry(
        checkRunning,
        Schedule.spaced("250 millis").pipe(Schedule.upTo({ duration: "15 seconds" })),
      ),
    ),
  ),
);

const importThrough = Effect.fnUntraced(function* <E, R>(
  options: ImportOptions,
  door: Effect.Effect<Door, E, R>,
) {
  const services = yield* Effect.context<R>();
  // Now, so that a missing sign-in is reported as that.
  yield* door;
  const send = async (path: string, init: RequestInit) => {
    const { url, headers } = await Effect.runPromiseWith(services)(door);
    return fetch(new URL(deployPath + path, url), { ...init, headers });
  };
  return yield* importFolder(options, send, (step) => Console.error(`${step} ...`));
});

const list = (names: readonly string[]) =>
  names.length > 20 ? `${names.slice(0, 20).join(", ")} and others` : names.join(", ");

export const importEntries = Effect.fnUntraced(function* ({
  local,
  ...options
}: ImportOptions & { readonly local: boolean }) {
  if (options.publish && !local)
    return yield* new ImportRefused({
      message:
        "Use --publish only with --local. For a live site, run the import without --publish and ask staff to publish drafts or approve records in Studio.",
    });
  const done = yield* local
    ? Effect.andThen(waitUntilRunning, importThrough(options, localDoor))
    : withSiteOrProject(
        ({ name }) =>
          Effect.flatMap(openLiveRuntime(name), ({ url, headers }) =>
            importThrough(
              options,
              Effect.map(headers, (current) => ({ url, headers: current })),
            ),
          ),
        ({ cloud, params }) =>
          Effect.flatMap(renewed(cloud.data.openImportDoor({ params })), (door) =>
            importThrough(options, door),
          ),
      );
  const { collection, dryRun, publish } = options;
  const counts = [
    [done.new, "new"],
    [done.changed, "changed"],
    [done.same, "the same as before"],
  ] as const;
  const known = counts.flatMap(([names, what]) =>
    names.length ? [`${names.length} ${what}`] : [],
  );
  const sentences = [
    `${dryRun ? "Nothing was changed. This would come into" : "Imported into"} ${collection}: ${known.join(", ") || "nothing"}.`,
  ];
  if (dryRun && done.numbers.length)
    sentences.push(`Numbers were read like this: ${sayNumbers(done.numbers)}.`);
  const isTable = done.made === "records" || done.made === "people";
  if (done.left.length)
    sentences.push(
      `${isTable ? "Staff or the site have changed or deleted" : "Staff have changed, planned, published, withdrawn or deleted"} these since the last import, so they stay as they are: ${list(done.left)}.`,
    );
  if (done.uninvited)
    sentences.push(
      `${done.uninvited === 1 ? "1 person of this site has" : `${done.uninvited} people of this site have`} an address and can't sign in yet, because only staff let people in. Invite them in Studio, under People.`,
    );
  if (isTable && !done.moderated)
    return { text: sentences.join("\n"), data: { ...done, dryRun } } satisfies Answer;
  sentences.push(...done.remarks);
  if (publish) {
    const [would, did] = isTable
      ? ["This would approve", "Approved"]
      : ["This would publish", "Published"];
    sentences.push(`${dryRun ? would : did} ${done.published.length}.`);
  } else if (done.new.length) {
    sentences.push(
      isTable
        ? "Staff can approve pending records in Studio."
        : "Staff can review and publish drafts in Studio.",
    );
    if (local) sentences.push("To do this locally, add --publish to the same command.");
  }
  return { text: sentences.join("\n"), data: { ...done, dryRun } } satisfies Answer;
});
