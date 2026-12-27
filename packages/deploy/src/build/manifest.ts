import { createHash } from "node:crypto";

import { noAddedModules } from "@repo/definition/hosting";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { fingerprint } from "./fingerprint.ts";
import type { SiteBuild } from "./read-build.ts";

/** The SHA-256 of a file's bytes, in hexadecimal digits. */
export const FileHash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
const StoredFile = Schema.Struct({
  hash: FileHash,
  size: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
type StoredFile = typeof StoredFile.Type;

/** In an upload it is the name of a part. The part with the bindings is called "metadata". */
const ModuleName = Schema.String.check(
  Schema.makeFilter((name) => name !== "metadata" || "A file of a build can't have this name"),
);

/**
 * A build as Pakshi Cloud stores it: this as JSON, and each file once under its hash. It has what
 * `readBuild` found, and nothing about where or for whom it was built.
 */
export const BuildManifest = Schema.Struct({
  definition: SiteDefinitionSchema,
  main: Schema.String,
  compatibility: Schema.Struct({ date: Schema.String, flags: Schema.Array(Schema.String) }),
  modules: Schema.Array(
    Schema.Struct({ name: ModuleName, type: Schema.String, ...StoredFile.fields }),
  ),
  /** The files for browsers. */
  assets: Schema.Array(
    Schema.Struct({ path: Schema.String.check(Schema.isStartingWith("/")), ...StoredFile.fields }),
  ),
  /** The file with the modules that the site added, for its Runtime. Without it, there are none. */
  added: Schema.optionalKey(StoredFile),
});
export type BuildManifest = typeof BuildManifest.Type;

/** Names a stored build. It is the `fingerprint` of its manifest. */
export const BuildId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u));

const Stored = Schema.fromJsonString(BuildManifest);

/** What is kept of a build, and the hash of that, which is its ID. */
export const encodeBuild = (manifest: BuildManifest) =>
  Effect.map(Schema.encodeEffect(Stored)(manifest).pipe(Effect.orDie), (text) => ({
    text,
    build: fingerprint([text]),
  }));

/** Each file of a build once. */
export const filesOf = ({ modules, assets, added }: BuildManifest) =>
  new Map(
    [...modules, ...assets, ...(added ? [added] : [])].map(({ hash, size }) => [
      hash,
      { hash, size },
    ]),
  );

/** Turns a build into what Pakshi Cloud stores: the manifest, and the bytes of each file by hash. */
export function packBuild({ definition, main, compatibility, modules, assets, added }: SiteBuild) {
  const files = new Map<string, Uint8Array>();
  const add = (bytes: Uint8Array): StoredFile => {
    const hash = createHash("sha256").update(bytes).digest("hex");
    files.set(hash, bytes);
    return { hash, size: bytes.byteLength };
  };
  const manifest: BuildManifest = {
    definition,
    main,
    compatibility,
    modules: modules.map(({ name, content_type, content_base64 }) => ({
      name,
      type: content_type,
      ...add(Buffer.from(content_base64, "base64")),
    })),
    assets: assets.map(({ path, bytes }) => ({ path, ...add(bytes) })),
    ...(added !== noAddedModules && { added: add(Buffer.from(added)) }),
  };
  return { manifest, files };
}
