import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { sharedPackages } from "@repo/runtime-assembly";
import { build, type BuildOptions } from "esbuild";

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const image = file("../image/");

rmSync(image, { recursive: true, force: true });
// The container assembles Runtimes, so it needs these packages as files. Alchemy and everything
// else fit into one file, which loads several times faster.
execFileSync(
  "pnpm",
  [
    "pm",
    "deploy",
    "--filter=@repo/runtime-assembly",
    "--prod",
    "--legacy",
    "--os=linux",
    "--cpu=x64",
    "--libc=glibc",
    image,
  ],
  { cwd: file("../../../"), stdio: ["ignore", "ignore", "inherit"] },
);

const bundle = {
  bundle: true,
  format: "esm",
  logLevel: "error",
} satisfies BuildOptions;

await build({
  ...bundle,
  entryPoints: [file("../container/main.ts")],
  outfile: image + "main.mjs",
  platform: "node",
  target: "node26",
  minify: true,
  keepNames: true,
  external: [
    "@pakshi/*",
    "esbuild",
    "miniflare",
    // Alchemy only loads these on Bun or a Mac, or to build a website.
    "*.node",
    "@alchemy.run/frontend-frameworks/*",
    "@effect/platform-bun/*",
    "@rolldown/*",
    "bun:*",
    "cloudflare:*",
    "fsevents",
  ],
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
  plugins: [
    {
      name: "build-tools",
      setup(plugin) {
        // Alchemy imports these at the start, to bundle Workers and to run them on this machine.
        // A release only uploads finished ones.
        const tools = /^(?:rolldown|vite|workerd|react-devtools-core)(?:\/.*)?$/;
        plugin.onResolve({ filter: tools }, ({ path }) => ({ path, namespace: "unused" }));
        plugin.onLoad({ filter: /.*/, namespace: "unused" }, () => ({
          contents: "module.exports = {};",
        }));
        // It also looks up files of its own for them, which aren't in the image.
        plugin.onLoad(
          { filter: /\/node_modules\/(?:alchemy|@alchemy\.run)\/.*\.js$/ },
          async ({ path }) => ({
            contents: (await readFile(path, "utf8")).replaceAll("import.meta.resolve(", "String("),
          }),
        );
      },
    },
  ],
});
await build({
  ...bundle,
  entryPoints: [fileURLToPath(import.meta.resolve("@repo/runtime-worker"))],
  outfile: image + "runtime.mjs",
  platform: "neutral",
  mainFields: ["module", "main"],
  conditions: ["workerd", "worker"],
  external: ["cloudflare:*", "node:*", ...sharedPackages.flatMap((name) => [name, name + "/*"])],
});
