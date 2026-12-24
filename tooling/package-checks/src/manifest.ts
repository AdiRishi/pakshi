import { readFile } from "node:fs/promises";
import { join } from "node:path";

import * as Schema from "effect/Schema";

const entries = Schema.Record(Schema.String, Schema.String);
const parseManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.String,
      version: Schema.String,
      license: Schema.String,
      type: Schema.Literal("module"),
      exports: Schema.optional(entries),
      bin: Schema.optional(entries),
      dependencies: Schema.optional(entries),
      peerDependencies: Schema.optional(entries),
    }),
  ),
);

export const publicManifest = async (directory: string) =>
  parseManifest(await readFile(join(directory, "package.json"), "utf8"));

const parseVersion = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String })),
);

export async function installedVersion(name: string) {
  return parseVersion(await readFile(join("node_modules", name, "package.json"), "utf8")).version;
}
