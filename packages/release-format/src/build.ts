import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

import { RuntimeConfig, validateModules } from "@repo/module-plan";
import * as Schema from "effect/Schema";

import { assetPath, modulePath, requiredSource, sourcePath } from "./paths.ts";

export interface BuildFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface ReleaseBuild {
  readonly id: string;
  readonly config: RuntimeConfig;
  readonly mainModule: string;
  readonly modules: readonly BuildFile[];
  readonly assets: readonly BuildFile[];
  readonly source: readonly BuildFile[];
}

function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
export const parseBuildId = Schema.decodeUnknownSync(digest);
const files = Schema.Array(
  Schema.Struct({ path: Schema.NonEmptyString, size: Schema.Natural, sha256: digest }),
);
const manifest = Schema.Struct({
  format: Schema.Literal(2).annotate({
    message: "Unsupported build format. Build the site again and deploy to a fresh Runtime.",
  }),
  builder: Schema.Literal("cf-build-v1"),
  sdk: Schema.Literal("modules-v2"),
  compatibilityDate: Schema.Literal("2026-12-01"),
  compatibilityFlags: Schema.Tuple([Schema.Literal("nodejs_compat")]),
  config: RuntimeConfig,
  mainModule: Schema.NonEmptyString,
  modules: files,
  assets: files,
  source: files,
  sourceRevision: digest,
});
const parseHeader = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ id: digest, manifest })),
  { onExcessProperty: "error" },
);

function describe(files: readonly BuildFile[]) {
  return files.map(({ path, bytes }) => ({ path, size: bytes.byteLength, sha256: sha256(bytes) }));
}

function headerFor(build: Omit<ReleaseBuild, "id">) {
  const source = describe(build.source);
  const metadata: typeof manifest.Type = {
    format: 2,
    builder: "cf-build-v1",
    sdk: "modules-v2",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    config: Schema.decodeSync(RuntimeConfig, { onExcessProperty: "error" })(build.config),
    mainModule: build.mainModule,
    modules: describe(build.modules),
    assets: describe(build.assets),
    source,
    sourceRevision: sha256(Buffer.from(JSON.stringify(source))),
  };
  return { id: sha256(Buffer.from(JSON.stringify(metadata))), manifest: metadata };
}

function validateBuild(build: Omit<ReleaseBuild, "id">) {
  validateModules(build.config);
  for (const [files, accepted] of [
    [build.modules, modulePath],
    [build.assets, assetPath],
    [build.source, sourcePath],
  ] as const) {
    const seen = new Set<string>();
    for (const { path } of files) {
      if (!accepted(path) || seen.has(path.toLowerCase()))
        throw new Error(`Invalid or duplicate release path: ${path}`);
      seen.add(path.toLowerCase());
    }
  }
  if (!build.modules.some((file) => file.path === build.mainModule))
    throw new Error("The site entry point is missing.");
  for (const path of requiredSource) {
    if (!build.source.some((file) => file.path === path))
      throw new Error(`The source snapshot needs ${path}.`);
  }
  if (!build.source.some((file) => file.path.startsWith("src/")))
    throw new Error("The source snapshot needs the site's src directory.");
}

export function sealBuild(build: Omit<ReleaseBuild, "id">): ReleaseBuild {
  validateBuild(build);
  const { id, manifest } = headerFor(build);
  return { ...build, id, config: manifest.config };
}

// A single JSON line indexes the following binary files in module, asset and source order.
export function encodeBuild(build: ReleaseBuild): Uint8Array {
  const header = headerFor(build);
  if (header.id !== build.id) throw new Error("The build has changed since it was sealed.");
  return Buffer.concat([
    Buffer.from(JSON.stringify(header) + "\n"),
    ...[...build.modules, ...build.assets, ...build.source].map((file) => file.bytes),
  ]);
}

export function decodeBuild(bytes: Uint8Array): ReleaseBuild {
  const end = bytes.indexOf(10);
  if (end === -1) throw new Error("Missing build manifest.");
  const { id, manifest } = parseHeader(Buffer.from(bytes.subarray(0, end)).toString("utf8"));
  if (
    sha256(Buffer.from(JSON.stringify(manifest))) !== id ||
    sha256(Buffer.from(JSON.stringify(manifest.source))) !== manifest.sourceRevision
  ) {
    throw new Error("The build manifest checksum does not match.");
  }
  let offset = end + 1;
  function read(entries: typeof files.Type) {
    return entries.map(({ path, size, sha256: expected }) => {
      const data = bytes.subarray(offset, offset + size);
      if (data.byteLength !== size || sha256(data) !== expected)
        throw new Error(`Invalid checksum for ${path}.`);
      offset += size;
      return { path, bytes: data };
    });
  }
  const build = {
    id,
    config: manifest.config,
    mainModule: manifest.mainModule,
    modules: read(manifest.modules),
    assets: read(manifest.assets),
    source: read(manifest.source),
  };
  if (offset !== bytes.byteLength) throw new Error("Unexpected data after the build.");
  validateBuild(build);
  return build;
}
