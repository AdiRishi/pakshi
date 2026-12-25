#!/usr/bin/env node
// Builds a package for npm: `dist` is what gets published, with nothing from this workspace in it.
import { existsSync } from "node:fs";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";

import { build } from "tsdown";

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly type: "module";
  /** Internal modules that differ between the browser and the server. */
  readonly imports?: { readonly [name: string]: { readonly [condition: string]: string } };
  readonly exports: { readonly [path: string]: string };
  readonly sideEffects?: boolean;
  readonly dependencies?: { readonly [name: string]: string };
  readonly peerDependencies?: { readonly [name: string]: string };
  readonly peerDependenciesMeta?: { readonly [name: string]: { readonly optional: boolean } };
}

// SAFETY: This runs only for our own packages, and their manifests are in this repository.
const {
  name,
  version,
  license,
  type,
  imports = {},
  exports,
  sideEffects = true,
  dependencies = {},
  peerDependencies = {},
  peerDependenciesMeta = {},
} = JSON.parse(await readFile("package.json", "utf8")) as Manifest;

const sourceOf = (file: string) => `src/${basename(file, ".js")}.ts`;
const typed = Object.values(exports).map(sourceOf);

await build({
  entry: [
    ...typed,
    ...Object.values(imports).flatMap((files) => Object.values(files).map(sourceOf)),
  ],
  platform: "neutral",
  target: "esnext",
  fixedExtension: false,
  clean: true,
  dts: { entry: typed },
  deps: { alwaysBundle: [/^@repo\//u], neverBundle: [/^node:/u, /^#/u] },
});

/** The package is published from `dist`, so its files are beside the manifest. */
const published = (files: { readonly [path: string]: string }) =>
  Object.fromEntries(Object.entries(files).map(([path, file]) => [path, `./${basename(file)}`]));

const withTypes = Object.fromEntries(
  Object.entries(published(exports)).map(([path, file]) => [
    path,
    { types: file.replace(/\.js$/u, ".d.ts"), default: file },
  ]),
);
const manifest = {
  name,
  version,
  license,
  type,
  sideEffects,
  imports: Object.fromEntries(
    Object.entries(imports).map(([path, files]) => [path, published(files)]),
  ),
  exports: withTypes,
  dependencies,
  peerDependencies,
  peerDependenciesMeta,
};
await writeFile("dist/package.json", `${JSON.stringify(manifest, null, 2)}\n`);
await copyFile(new URL("../../../LICENSE", import.meta.url), "dist/LICENSE");
if (existsSync("README.md")) await copyFile("README.md", "dist/README.md");
