import { execFileSync } from "node:child_process";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

import * as Schema from "effect/Schema";

const readArchives = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.ArrayEnsure(Schema.Struct({ name: Schema.String, filename: Schema.String })),
  ),
);

// Resolve transitive dependencies from this build even if an older version exists on npm.
export function pack(directory: string, packages: readonly string[]) {
  const archives = readArchives(
    execFileSync(
      "pnpm",
      [
        ...packages.flatMap((name) => ["--filter-prod", name + "..."]),
        "pack",
        "--pack-destination",
        directory,
        "--json",
      ],
      { cwd: fileURLToPath(new URL("../../../", import.meta.url)), encoding: "utf8" },
    ),
  );
  return Object.fromEntries(
    archives.map(({ name, filename }) => [name, "file:" + join(directory, basename(filename))]),
  );
}
