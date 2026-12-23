#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import * as Schema from "effect/Schema";

import { publicManifest } from "./manifest.ts";

const pkg = await publicManifest(process.cwd());
const readArchives = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.ArrayEnsure(Schema.Struct({ name: Schema.String, filename: Schema.String })),
  ),
);

const cwd = await mkdtemp(join(tmpdir(), "pakshi-consumer-"));
try {
  const archives = readArchives(
    execFileSync(
      "pnpm",
      ["--filter-prod", `${pkg.name}...`, "pack", "--pack-destination", cwd, "--json"],
      { encoding: "utf8" },
    ),
  );

  // Install only the package under test. Resolve its transitive dependencies
  // from the same build, even when older versions exist on npm.
  const overrides = Object.fromEntries(
    archives.map(({ name, filename }) => [name, `file:./${basename(filename)}`]),
  );
  await writeFile(join(cwd, "pnpm-workspace.yaml"), JSON.stringify({ hoist: false, overrides }));
  await writeFile(
    join(cwd, "package.json"),
    JSON.stringify({ private: true, type: "module", dependencies: { [pkg.name]: pkg.version } }),
  );
  await writeFile(
    join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        module: "nodenext",
        target: "esnext",
        lib: ["esnext", "dom", "dom.iterable"],
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        types: [],
      },
    }),
  );
  const imports = Object.keys(pkg.exports ?? {}).map(
    (key, index) => `import * as entry${index} from "${pkg.name}${key.slice(1)}";`,
  );
  await writeFile(join(cwd, "index.ts"), imports.join("\n"));

  execFileSync("pnpm", ["install", "--ignore-scripts", "--offline", "--silent"], {
    cwd,
    stdio: "inherit",
  });
  execFileSync("tsc", ["--project", cwd], { cwd, stdio: "inherit" });
  execFileSync(process.execPath, ["index.ts"], { cwd, stdio: "inherit" });
  for (const command of Object.keys(pkg.bin ?? {})) {
    execFileSync(join(cwd, "node_modules", ".bin", command), ["--help"], { cwd, stdio: "inherit" });
  }
} finally {
  await rm(cwd, { recursive: true, force: true });
}
