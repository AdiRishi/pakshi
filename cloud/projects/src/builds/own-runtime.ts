import * as Effect from "effect/Effect";

import { writeObject } from "../account/bucket.ts";
import { keysOf, listRuntimes } from "./runtimes.ts";

/** Reads the version of the Runtime that a program brings along: its name, and what `packRuntime` made. */
export type OwnRuntime = (part: "version" | "about" | "files") => Promise<Uint8Array>;

export const bundledVersion = (read: OwnRuntime) =>
  Effect.promise(async () => new TextDecoder().decode(await read("version")));

/** All versions that a project can have. The program's own one is among them from the first look. */
export const withOwn = Effect.fn("withOwn")(function* (read: OwnRuntime) {
  const own = (part: Parameters<OwnRuntime>[0]) => Effect.promise(() => read(part));
  const version = yield* bundledVersion(read);
  const stored = yield* listRuntimes;
  if (stored.some((one) => one.version === version)) return { version, stored };
  const keys = keysOf(version);
  yield* writeObject(keys.files, yield* own("files"));
  // Last, because it says that the version is there.
  yield* writeObject(keys.about, yield* own("about"));
  return { version, stored: yield* listRuntimes };
});
