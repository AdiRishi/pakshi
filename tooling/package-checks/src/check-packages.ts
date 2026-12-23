import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { getPackages } from "@manypkg/get-packages";
import * as Schema from "effect/Schema";

import { publicManifest } from "./manifest.ts";

const { packages, rootDir } = await getPackages(process.cwd());
const published = packages.filter(({ packageJson }) => !packageJson.private);
const filters = published.map(({ packageJson }) => `--filter=${packageJson.name}`);
const readArchives = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ name: Schema.String, filename: Schema.String })),
  ),
);

const directory = await mkdtemp(join(tmpdir(), "pakshi-consumers-"));
try {
  const archives = readArchives(
    execFileSync("pnpm", [...filters, "pack", "--pack-destination", directory, "--json"], {
      cwd: rootDir,
      encoding: "utf8",
    }),
  );

  // Each consumer can resolve only its own archive. Overrides keep transitive
  // imports on this build even when an older version exists on npm.
  const overrides = Object.fromEntries(
    archives.map(({ name, filename }) => [name, `file:./${basename(filename)}`]),
  );
  await writeFile(
    join(directory, "pnpm-workspace.yaml"),
    JSON.stringify({
      packages: ["consumer-*"],
      hoist: false,
      overrides,
    }),
  );
  await writeFile(join(directory, "package.json"), JSON.stringify({ private: true }));
  await writeFile(
    join(directory, "tsconfig.json"),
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

  const consumers = [];
  for (const { dir } of published) {
    const pkg = await publicManifest(dir);
    const cwd = join(directory, `consumer-${pkg.name.replace("/", "-")}`);
    await mkdir(cwd);
    await writeFile(
      join(cwd, "package.json"),
      JSON.stringify({
        private: true,
        type: "module",
        dependencies: { [pkg.name]: pkg.version },
      }),
    );
    const imports = Object.keys(pkg.exports ?? {}).map(
      (key, index) => `import * as entry${index} from "${pkg.name}${key.slice(1)}";`,
    );
    await writeFile(join(cwd, "index.ts"), imports.join("\n"));
    consumers.push({ cwd, commands: Object.keys(pkg.bin ?? {}) });
  }

  execFileSync("pnpm", ["install", "--ignore-scripts", "--offline", "--silent"], {
    cwd: directory,
    stdio: "inherit",
  });
  execFileSync("tsc", ["--project", directory], { stdio: "inherit" });
  for (const { cwd, commands } of consumers) {
    execFileSync(process.execPath, ["index.ts"], { cwd, stdio: "inherit" });
    for (const command of commands) {
      execFileSync(join(cwd, "node_modules", ".bin", command), ["--help"], {
        cwd,
        stdio: "inherit",
      });
    }
  }
  console.log(`Verified ${consumers.length} packages outside the repository.`);
} finally {
  await rm(directory, { recursive: true, force: true });
}
