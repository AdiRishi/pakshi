import { createHash } from "node:crypto";
import { openAsBlob } from "node:fs";

import { usualMostMb } from "@repo/definition";
import { readPicture } from "@repo/files/picture";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Mime from "effect/http/Mime";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

/** A picture or a document that an entry names. */
export interface ImportFile {
  readonly path: string;
  readonly type: string;
  readonly bytes: number;
  readonly modified: number;
  /** Another one whenever the content is different. */
  readonly hash: string;
  /** What a field for pictures would say about it, or `null` if it is one that browsers show. */
  readonly notAPicture: string | null;
  /** 0 for anything but a picture. */
  readonly width: number;
  readonly height: number;
}

const measure = Effect.fnUntraced(function* (path: string, bytes: number) {
  const fs = yield* FileSystem.FileSystem;
  const nothing = { width: 0, height: 0 };
  if (bytes > usualMostMb * 1024 * 1024)
    return { ...nothing, notAPicture: `This picture is larger than ${usualMostMb} MB.` };
  return yield* readPicture(yield* fs.readFile(path)).pipe(
    Effect.map(({ width, height }) => ({ width, height, notAPicture: null })),
    Effect.catchTag("Refusal", ({ message }) =>
      Effect.succeed({ ...nothing, notAPicture: message }),
    ),
  );
});

/**
 * Looks at a file that an entry names. `undefined` if it isn't in the folder. A text from another
 * website can name any file of this computer, and none of those may be published.
 */
export const lookAtFile = Effect.fnUntraced(
  function* (folder: string, name: string) {
    const fs = yield* FileSystem.FileSystem;
    const { join, sep } = yield* Path.Path;
    const root = yield* fs.realPath(folder);
    const path = yield* fs.realPath(join(root, name));
    const { type: kind, size, mtime } = yield* fs.stat(path);
    if (!path.startsWith(root + sep) || kind !== "File") return undefined;
    const hash = createHash("sha256");
    yield* Stream.runForEach(fs.stream(path), (chunk) => Effect.sync(() => hash.update(chunk)));
    const file: ImportFile = {
      path,
      type: Option.getOrElse(Mime.getType(name), () => "application/octet-stream"),
      bytes: Number(size),
      modified: Option.match(mtime, { onNone: () => 0, onSome: (time) => time.getTime() }),
      hash: hash.digest("hex"),
      ...(yield* measure(path, Number(size))),
    };
    return file;
  },
  Effect.catchTag("PlatformError", () => Effect.undefined),
);

/** The file as a browser would upload it. It is read while it is sent. */
export const openFile = Effect.fnUntraced(function* ({ path, type, modified }: ImportFile) {
  const { basename } = yield* Path.Path;
  const blob = yield* Effect.promise(() => openAsBlob(path, { type }));
  return new File([blob], basename(path), { type, lastModified: modified });
});
