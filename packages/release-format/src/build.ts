import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

import { RuntimeConfig, validateModules } from "@repo/module-plan";
import { settingPattern, settingTypes, type SiteSettings } from "@repo/protocol";
import * as Schema from "effect/Schema";

import { modulePath, requiredSource, safePath, sourcePath } from "./paths.ts";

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
  /** Paths such as `/*.mp4` that the site's own code answers, even if there is a file for them. */
  readonly workerFirst?: readonly string[];
  readonly workflows?: readonly WorkflowBundle[];
  /** The names and types of what the site's own code needs from its operator. */
  readonly settings?: SiteSettings;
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
const workflow = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,62}$/u)),
  revision: digest,
  sdk: Schema.Literal("modules-v2"),
  size: Schema.Int.check(Schema.isGreaterThan(0)),
});
const workflowFiles = Schema.Array(workflow).check(Schema.isNonEmpty());
export type WorkflowBundle = Omit<typeof workflow.Type, "size"> & { readonly bytes: Uint8Array };

export function workflowBundle(name: string, bytes: Uint8Array): WorkflowBundle {
  return {
    name: Schema.decodeSync(workflow.fields.name)(name),
    revision: sha256(bytes),
    sdk: "modules-v2",
    bytes,
  };
}

function describeWorkflows(bundles: readonly WorkflowBundle[]) {
  const entries = bundles.map(({ name, revision, sdk, bytes }) => {
    if (sha256(bytes) !== revision) throw new Error(`Invalid workflow checksum for ${name}.`);
    return { name, revision, sdk, size: bytes.byteLength };
  });
  return Schema.decodeSync(workflowFiles)(entries);
}

const siteSettings = Schema.Record(
  Schema.String.check(Schema.isPattern(settingPattern)),
  Schema.Literals(settingTypes),
);

export const workerFirstRule = Schema.String.check(Schema.isPattern(/^!?\/[^\s]*$/u));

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
  workerFirst: Schema.optionalKey(Schema.Array(workerFirstRule)),
  source: files,
  sourceRevision: digest,
  workflows: Schema.optionalKey(workflowFiles),
  settings: Schema.optionalKey(siteSettings),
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
    ...(build.workerFirst?.length && { workerFirst: build.workerFirst }),
    source,
    sourceRevision: sha256(Buffer.from(JSON.stringify(source))),
    ...(build.workflows?.length && { workflows: describeWorkflows(build.workflows) }),
    ...(build.settings && { settings: Schema.decodeSync(siteSettings)(build.settings) }),
  };
  return { id: sha256(Buffer.from(JSON.stringify(metadata))), manifest: metadata };
}

function validateBuild(build: Omit<ReleaseBuild, "id">) {
  validateModules(build.config);
  for (const [files, accepted] of [
    [build.modules, modulePath],
    [build.assets, safePath],
    [build.source, sourcePath],
  ] as const) {
    const seen = new Set<string>();
    for (const { path } of files) {
      if (!accepted(path) || seen.has(path.toLowerCase()))
        throw new Error(`Invalid or duplicate release path: ${path}`);
      seen.add(path.toLowerCase());
    }
  }
  const names = build.workflows?.map((entry) => entry.name);
  if (names && new Set(names).size !== names.length)
    throw new Error("Select only one revision per workflow.");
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

// A single JSON line indexes the following binary files in manifest order.
export function encodeBuild(build: ReleaseBuild): Uint8Array<ArrayBuffer> {
  const header = headerFor(build);
  if (header.id !== build.id) throw new Error("The build has changed since it was sealed.");
  return Buffer.concat([
    Buffer.from(JSON.stringify(header) + "\n"),
    ...[...build.modules, ...build.assets, ...build.source, ...(build.workflows ?? [])].map(
      (file) => file.bytes,
    ),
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
  function readFile(path: string, size: number, expected: string) {
    const data = bytes.subarray(offset, offset + size);
    if (data.byteLength !== size || sha256(data) !== expected)
      throw new Error(`Invalid checksum for ${path}.`);
    offset += size;
    return data;
  }
  function read(entries: typeof files.Type) {
    return entries.map(({ path, size, sha256 }) => ({ path, bytes: readFile(path, size, sha256) }));
  }
  const build = {
    id,
    config: manifest.config,
    mainModule: manifest.mainModule,
    modules: read(manifest.modules),
    assets: read(manifest.assets),
    ...(manifest.workerFirst && { workerFirst: manifest.workerFirst }),
    source: read(manifest.source),
    ...(manifest.workflows && {
      workflows: manifest.workflows.map(({ size, ...pin }) => ({
        ...pin,
        bytes: readFile(pin.name, size, pin.revision),
      })),
    }),
    ...(manifest.settings && { settings: manifest.settings }),
  };
  if (offset !== bytes.byteLength) throw new Error("Unexpected data after the build.");
  validateBuild(build);
  return build;
}
