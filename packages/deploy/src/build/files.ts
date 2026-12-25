import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { Asset } from "../cloudflare/assets.ts";
import type { Module } from "../cloudflare/workers.ts";
import { fingerprint } from "./fingerprint.ts";

export class BuildUnreadable extends Schema.TaggedError<
  BuildUnreadable,
  { readonly brand: unique symbol }
>("@repo/deploy/BuildUnreadable")("BuildUnreadable", {
  directory: Schema.String,
  detail: Schema.String,
}) {
  override get message() {
    return `There is no usable build in ${this.directory}. ${this.detail} Build the site again with \`vite build\`, or run \`npx pakshi deploy\` without --prebuilt.`;
  }
}

export interface BuiltFile {
  /** Its path in the build, such as "assets/index.js". */
  readonly name: string;
  readonly bytes: Uint8Array;
}

/** Every file below a directory by its path there, such as "assets/index.js". */
export const readFiles = Effect.fn("readFiles")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = yield* fs.readDirectory(directory, { recursive: true });
  const files = yield* Effect.forEach(
    entries.toSorted(),
    Effect.fnUntraced(function* (entry) {
      const file = path.join(directory, entry);
      if ((yield* fs.stat(file)).type !== "File") return [];
      return [{ name: entry.split(path.sep).join("/"), bytes: yield* fs.readFile(file) }];
    }),
    { concurrency: 16 },
  );
  return files.flat();
});

/** A file for the browser. */
export interface AssetWithBytes extends Asset {
  readonly bytes: Uint8Array;
}

export const assetOf = ({ name, bytes }: BuiltFile): AssetWithBytes => ({
  path: `/${name}`,
  // Cloudflare keeps the content type with the hash, and it follows from the extension.
  hash: fingerprint([bytes, /\.[^./]+$/u.exec(name)?.[0] ?? ""]),
  size: bytes.byteLength,
  bytes,
});

const moduleTypes: ReadonlyMap<string, string> = new Map([
  ["js", "application/javascript+module"],
  ["mjs", "application/javascript+module"],
  ["wasm", "application/wasm"],
  ["map", "application/source-map"],
  ["txt", "text/plain"],
  ["html", "text/plain"],
  ["sql", "text/plain"],
]);

/** What Cloudflare calls a file of a Worker's code. */
export const moduleOf = (name: string, bytes: Uint8Array): Module => ({
  name,
  content_type: moduleTypes.get(name.split(".").at(-1) ?? "") ?? "application/octet-stream",
  content_base64: Buffer.from(bytes).toString("base64"),
});

export const textModule = (name: string, text: string): Module => ({
  name,
  content_type: "text/plain",
  content_base64: Buffer.from(text).toString("base64"),
});
