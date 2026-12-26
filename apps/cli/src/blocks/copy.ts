import { dirname } from "node:path";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import type { CopiedFile } from "./copied.ts";
import { InTheWay } from "./errors.ts";

/** Copies files of the package into `src/blocks`, all of them or none. */
export const copyFiles = Effect.fnUntraced(function* (
  names: readonly string[],
  shipped: ReadonlyMap<string, string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const files = names.map((from): readonly [string, CopiedFile] => [
    `src/blocks/${from}`,
    { from, original: shipped.get(from) ?? "" },
  ]);
  const taken = yield* Effect.filter(
    files,
    Effect.fnUntraced(function* ([path, { original }]) {
      return (yield* fs.exists(path)) && (yield* fs.readFileString(path)) !== original;
    }),
  );
  if (taken.length) return yield* new InTheWay({ paths: taken.map(([path]) => path) });
  for (const [path, { original }] of files) {
    yield* fs.makeDirectory(dirname(path), { recursive: true });
    yield* fs.writeFileString(path, original);
  }
  return files;
});
