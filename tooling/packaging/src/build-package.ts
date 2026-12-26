#!/usr/bin/env node
// Builds a package for npm: `dist` is what gets published, with nothing from this workspace in it.
// `build-package marked` gives the npm package marked a file of its own, so that a site which doesn't
// use it leaves it out.
import { existsSync } from "node:fs";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";

import { build } from "tsdown";

/** Files by the name under which others ask for them. */
interface Files {
  readonly [name: string]: string;
}
interface Manifest {
  /** The programs of the package. */
  readonly bin?: Files;
  /** Internal modules that differ between the browser and the server. */
  readonly imports?: { readonly [name: string]: Files };
  readonly exports?: Files;
  readonly dependencies?: Files;
  readonly peerDependencies?: Files;
}

// SAFETY: This runs only for our own packages, and their manifests are in this repository.
const manifest = JSON.parse(await readFile("package.json", "utf8")) as Manifest;
const { bin = {}, imports = {}, exports = {}, dependencies = {}, peerDependencies = {} } = manifest;

const sourcesOf = (files: Files) =>
  Object.values(files).map((file) => `src/${basename(file, ".js")}.ts`);
const all = new Set(
  [bin, exports, ...Object.values(imports)].flatMap((files) => Object.values(files)),
);
const byName = Map.groupBy(all, (file) => basename(file));
for (const [name, files] of byName)
  if (files.length > 1)
    throw new Error(
      `${files.join(" and ")} would both become dist/${name}. Give one of them another name.`,
    );
const installed = Object.keys({ ...dependencies, ...peerDependencies });

const apart = process.argv.slice(2);

await build({
  entry: [...sourcesOf(bin), ...sourcesOf(exports), ...Object.values(imports).flatMap(sourcesOf)],
  platform: Object.keys(bin).length ? "node" : "neutral",
  target: "esnext",
  fixedExtension: false,
  clean: true,
  dts: Object.keys(exports).length ? { entry: sourcesOf(exports) } : false,
  deps: {
    // Whatever npm doesn't install beside the package has to be in it.
    alwaysBundle: [/./u],
    neverBundle: [
      /^(?:node|cloudflare):/u,
      /^#/u,
      ...installed.map((name) => new RegExp(`^${name}(?:/|$)`, "u")),
    ],
    onlyBundle: false,
  },
  outputOptions: {
    codeSplitting: {
      groups: apart.map((name) => ({ name, test: new RegExp(`/node_modules/${name}/`, "u") })),
    },
  },
});

/** The package is published from `dist`, so its files are beside the manifest. */
const published = (files: Files) =>
  Object.fromEntries(Object.entries(files).map(([name, file]) => [name, `./${basename(file)}`]));

const forNpm = {
  ...manifest,
  scripts: undefined,
  devDependencies: undefined,
  publishConfig: undefined,
  bin: published(bin),
  imports: Object.fromEntries(
    Object.entries(imports).map(([name, files]) => [name, published(files)]),
  ),
  exports: Object.fromEntries(
    Object.entries(published(exports)).map(([path, file]) => [
      path,
      { types: file.replace(/\.js$/u, ".d.ts"), default: file },
    ]),
  ),
};
await writeFile("dist/package.json", `${JSON.stringify(forNpm, null, 2)}\n`);
await copyFile(new URL("../../../LICENSE", import.meta.url), "dist/LICENSE");
if (existsSync("README.md")) await copyFile("README.md", "dist/README.md");
