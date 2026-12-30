import { localKeyFile } from "@repo/local/key-file";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

export class NotRunning extends Schema.TaggedError<NotRunning, { readonly brand: unique symbol }>(
  "@pakshi/cli/NotRunning",
)("NotRunning", {}) {
  override get message() {
    return "The site doesn't run on this computer. Start it with `npm run dev` in another terminal, and run the command again.";
  }
}

/** Where a Runtime is, and the headers with which it takes orders from this command. */
export interface Door {
  readonly url: string;
  readonly headers: { readonly [name: string]: string };
}

const KeyFile = Schema.fromJsonString(
  Schema.Struct({ root: Schema.String, url: Schema.String, key: Schema.String }),
);

/** The Runtime that `npm run dev` runs for the site in this folder. Its key changes after a while. */
export const localDoor = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { root, url, key } = yield* Schema.decodeEffect(KeyFile)(
    yield* fs.readFileString(localKeyFile),
  );
  if (root !== (yield* fs.realPath("."))) return yield* new NotRunning();
  return { url, headers: { Authorization: `Bearer ${key}` } } satisfies Door;
}).pipe(Effect.mapError(() => new NotRunning()));

/** The file of a development server that has stopped is still there. */
export const checkRunning = Effect.flatMap(localDoor, ({ url }) =>
  Effect.tryPromise({ try: () => fetch(url), catch: () => new NotRunning() }),
);
