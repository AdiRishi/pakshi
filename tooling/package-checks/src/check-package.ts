#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { publicManifest } from "./manifest.ts";
import { pack } from "./pack.ts";

const pkg = await publicManifest(process.cwd());
const cwd = await mkdtemp(join(tmpdir(), "pakshi-consumer-"));
try {
  const overrides = pack(cwd, [pkg.name]);
  await writeFile(join(cwd, "pnpm-workspace.yaml"), JSON.stringify({ hoist: false, overrides }));
  const fixture = "tests/consumer.ts";
  const dependencies = { [pkg.name]: pkg.version };
  if (existsSync(fixture)) {
    for (const name of Object.keys(pkg.dependencies ?? {})) {
      if (overrides[name]) dependencies[name] = overrides[name];
    }
    await copyFile(fixture, join(cwd, "consumer.ts"));
  }
  // Names the modules a dependency's own types expect from another runtime.
  const ambient = "tests/ambient.d.ts";
  if (existsSync(ambient)) await copyFile(ambient, join(cwd, "ambient.d.ts"));
  await writeFile(
    join(cwd, "package.json"),
    JSON.stringify({ private: true, type: "module", dependencies }),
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

  execFileSync("pnpm", ["install", "--ignore-scripts", "--prefer-offline", "--silent"], {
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
