#!/usr/bin/env node
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";

import * as Record from "effect/Record";
import { build } from "tsdown";

import { publicManifest } from "./manifest.ts";

const pkg = await publicManifest(process.cwd());
const files = Object.values({ ...pkg.bin, ...pkg.exports });
const source = (file: string) => `src/${basename(file, ".js")}.ts`;
const typed = Object.values(pkg.exports ?? {}).map(source);

await build({
  entry: files.map(source),
  platform: pkg.bin ? "node" : "neutral",
  target: "esnext",
  fixedExtension: false,
  clean: true,
  dts: typed.length > 0 && { entry: typed },
  deps: { alwaysBundle: [/^@repo\//u] },
});

// pnpm resolves workspace versions even for devDependencies. Only the published
// dependencies have versions, so pack from a manifest containing those alone.
const publishPath = (file: string) => `./${basename(file)}`;
const manifest = {
  ...pkg,
  exports: pkg.exports && Record.map(pkg.exports, publishPath),
  bin: pkg.bin && Record.map(pkg.bin, publishPath),
};
await writeFile("dist/package.json", JSON.stringify(manifest, null, 2) + "\n");
await copyFile(new URL("../../../LICENSE", import.meta.url), "dist/LICENSE");
const readme = await readFile("README.md", "utf8").catch(() => null);
await writeFile(
  "dist/README.md",
  readme ??
    `# ${pkg.name}

Part of Pakshi, a TypeScript framework for sites on Cloudflare Workers. Start with the [agent guide](https://adirishi.github.io/pakshi/agents). In a Pakshi site, \`pnpm exec pakshi docs\` shows how to use this package.
`,
);
