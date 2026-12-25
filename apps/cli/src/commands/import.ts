import { openLiveRuntime } from "@repo/deploy";
import { localKeyFile } from "@repo/local/key-file";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { importFolder, type ImportOptions } from "../importing/import-folder.ts";
import type { Answer } from "../output.ts";
import { withSite } from "../with-site.ts";

export class NotRunning extends Schema.TaggedError<NotRunning, { readonly brand: unique symbol }>(
  "@pakshi/cli/NotRunning",
)("NotRunning", {}) {
  override get message() {
    return "The site doesn't run on this computer. Start it with `npm run dev` in another terminal, and run the command again.";
  }
}

/** Where the Runtime is, and the headers with which it takes orders from this command. */
interface Door {
  readonly url: string;
  readonly headers: { readonly [name: string]: string };
}

const KeyFile = Schema.fromJsonString(Schema.Struct({ url: Schema.String, key: Schema.String }));

const localDoor = FileSystem.FileSystem.use((fs) => fs.readFileString(localKeyFile)).pipe(
  Effect.flatMap(Schema.decodeEffect(KeyFile)),
  Effect.map(({ url, key }): Door => ({ url, headers: { Authorization: `Bearer ${key}` } })),
  Effect.mapError(() => new NotRunning()),
);

/** The file of a development server that has stopped is still there. */
const checkRunning = Effect.flatMap(localDoor, ({ url }) =>
  Effect.tryPromise({ try: () => fetch(url), catch: () => new NotRunning() }),
);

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
    return fetch(new URL(`/deploy${path}`, url), { ...init, headers });
  };
  return yield* importFolder(options, send, (step) => Console.error(`${step} ...`));
});

const list = (names: readonly string[]) =>
  names.length > 20 ? `${names.slice(0, 20).join(", ")} and others` : names.join(", ");

export const importEntries = Effect.fnUntraced(function* ({
  local,
  ...options
}: ImportOptions & { readonly local: boolean }) {
  const done = yield* local
    ? Effect.andThen(waitUntilRunning, importThrough(options, localDoor))
    : withSite(({ name }) =>
        Effect.flatMap(openLiveRuntime(name), ({ url, headers }) =>
          importThrough(
            options,
            Effect.map(headers, (current) => ({ url, headers: current })),
          ),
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
  const isTable = done.made === "records";
  if (done.left.length)
    sentences.push(
      `${isTable ? "Staff or the site have changed or deleted" : "Staff have changed, planned, withdrawn or deleted"} these since the last import, so they stay as they are: ${list(done.left)}.`,
    );
  if (isTable) return { text: sentences.join("\n"), data: { ...done, dryRun } } satisfies Answer;
  if (publish)
    sentences.push(`${dryRun ? "This would publish" : "Published"} ${done.published.length}.`);
  else if (done.new.length)
    sentences.push(
      "The new ones are drafts, which only staff see. Publish them in Studio, or add --publish to the same command.",
    );
  return { text: sentences.join("\n"), data: { ...done, dryRun } } satisfies Answer;
});
