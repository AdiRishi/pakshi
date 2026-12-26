import { Files } from "@repo/files";
import * as Effect from "effect/Effect";

import type { FileUse, FoundFile } from "./decode.ts";

/** Looks up the files that some values name, for `decode`. */
export const findFiles = Effect.fnUntraced(function* (
  uses: readonly Pick<FileUse, "id" | "private">[],
) {
  const files = yield* Files;
  const find = (isPrivate: boolean) => {
    const ids = uses.filter((use) => use.private === isPrivate).map(({ id }) => id);
    return ids.length
      ? files.describe([...new Set(ids)], { private: isPrivate })
      : Effect.succeed<ReadonlyMap<string, FoundFile>>(new Map());
  };
  const [open, hidden] = yield* Effect.all([find(false), find(true)], { concurrency: 2 });
  return ({ id, private: isPrivate }: Pick<FileUse, "id" | "private">) =>
    (isPrivate ? hidden : open).get(id);
});
