import { dirname } from "node:path";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import type { Copied, CopiedFile } from "./copied.ts";
import { InTheWay } from "./errors.ts";
import { withFirstLine, withoutFirstLine } from "./first-line.ts";
import type { Shipped } from "./shipped.ts";

interface NewFile {
  readonly from: string;
  readonly path: string;
}

/**
 * The files of these blocks that a site hasn't got. They go beside those that it has already, because
 * they import each other by their names.
 */
export function missingFiles(
  names: readonly string[],
  { files }: Copied,
  { blocks }: Shipped,
): readonly NewFile[] {
  const places = new Map([...files].map(([path, { from }]) => [from, path]));
  const missing = new Map<string, string>();
  for (const name of names) {
    const all = blocks.get(name)?.files ?? [];
    const beside = all.flatMap((from) => places.get(from) ?? missing.get(from) ?? [])[0];
    const folder = beside === undefined ? "src/blocks" : dirname(beside).replaceAll("\\", "/");
    for (const from of all)
      if (!places.has(from) && !missing.has(from)) missing.set(from, `${folder}/${from}`);
  }
  return [...missing].map(([from, path]) => ({ from, path }));
}

/** Copies files of the package into the site, all of them or none. */
export const copyFiles = Effect.fnUntraced(function* (
  names: readonly NewFile[],
  { files: shipped, version }: Shipped,
) {
  const fs = yield* FileSystem.FileSystem;
  const files = names.map(({ from, path }): readonly [string, CopiedFile] => [
    path,
    { from, original: withFirstLine(from, shipped.get(from) ?? "", version) },
  ]);
  const taken = yield* Effect.filter(
    files,
    Effect.fnUntraced(function* ([path, { original }]) {
      if (!(yield* fs.exists(path))) return false;
      return withoutFirstLine(yield* fs.readFileString(path)) !== withoutFirstLine(original);
    }),
  );
  if (taken.length) return yield* new InTheWay({ paths: taken.map(([path]) => path) });
  for (const [path, { original }] of files) {
    yield* fs.makeDirectory(dirname(path), { recursive: true });
    yield* fs.writeFileString(path, original);
  }
  return files;
});
