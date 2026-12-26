import { execFile } from "node:child_process";
import { cp, mkdir, mkdtempDisposable, rm, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { build } from "vite";

const cloud = resolve("../../cloud");
const hosted = resolve("dist/hosted");
await rm(hosted, { recursive: true, force: true });
for (const name of ["engine", "edge"]) {
  await build({
    root: join(cloud, name),
    configFile: false,
    envDir: false,
    logLevel: "error",
    resolve: { conditions: ["workerd", "worker", "module", "import", "default"] },
    ssr: { noExternal: true, target: "webworker" },
    build: {
      ssr: true,
      target: "esnext",
      minify: true,
      outDir: join(hosted, name, "bundle"),
      rolldownOptions: {
        input: { index: join(cloud, name, "src/worker.ts") },
        external: /^(node|cloudflare):/u,
        output: { codeSplitting: false },
      },
    },
  });
}

// The website uses the built command. Build it only when packing, without local settings or secrets.
const site = join(cloud, "site");
await mkdir(".turbo", { recursive: true });
await using copy = await mkdtempDisposable(resolve(".turbo/website-"));
for (const name of ["package.json", "tsconfig.json", "vite.config.ts", "src", "public"])
  await cp(join(site, name), join(copy.path, name), { recursive: true });
await symlink(join(site, "node_modules"), join(copy.path, "node_modules"), "junction");
await promisify(execFile)(process.execPath, ["node_modules/vite/bin/vite.js", "build"], {
  cwd: copy.path,
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    NODE_ENV: "production",
  },
});
await cp(join(copy.path, ".cloudflare/output/v1"), join(hosted, "site"), { recursive: true });
