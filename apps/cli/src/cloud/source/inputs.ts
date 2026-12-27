import { dirname, isAbsolute, join, relative, sep } from "node:path";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { ManifestFile } from "../../project.ts";
import { SourceRefused } from "./snapshot.ts";

const lockfiles = [
  "pnpm-lock.yaml",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
];

const excluded = (path: string) =>
  new SourceRefused({ reason: `Git excluded ${path}. Include this file in the site and rebuild.` });

const checkLockfiles = Effect.fnUntraced(function* (root: string, paths: ReadonlySet<string>) {
  const fs = yield* FileSystem.FileSystem;
  for (const name of lockfiles)
    if (!paths.has(name) && (yield* fs.exists(join(root, name)))) return yield* excluded(name);
  if (lockfiles.some((name) => paths.has(name))) return;
  for (let dir = root; dirname(dir) !== dir; dir = dirname(dir)) {
    if (yield* fs.exists(join(dir, ".git"))) return;
    for (const name of lockfiles) {
      const file = join(dirname(dir), name);
      if (yield* fs.exists(file))
        return yield* new SourceRefused({
          reason: `The lockfile ${relative(root, file)} is outside the site. Generate a lockfile in the site folder and rebuild.`,
        });
    }
  }
});

export const checkInputs = Effect.fnUntraced(function* (
  root: string,
  paths: ReadonlySet<string>,
  inputs: ReadonlySet<string>,
) {
  for (const file of ["package.json", "src/site.ts"])
    if (!paths.has(file)) return yield* excluded(file);
  yield* checkLockfiles(root, paths);
  const fs = yield* FileSystem.FileSystem;
  const manifest = yield* fs
    .readFileString(join(root, "package.json"))
    .pipe(Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(ManifestFile))));
  const packages = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.optionalDependencies,
  };
  const installed: string[] = [];
  for (const [name, version] of Object.entries(packages)) {
    if (
      /^(workspace|catalog):/u.test(version) ||
      /^(file:|link:|portal:)?(\.\.\/|\/)/u.test(version)
    )
      return yield* new SourceRefused({
        reason: `The dependency ${name} uses ${version} in package.json. Use a published version or move the dependency into the site and rebuild.`,
      });
    const folder = yield* fs
      .realPath(join(root, "node_modules", name))
      .pipe(Effect.orElseSucceed(() => null));
    if (folder) installed.push(folder + sep);
  }
  for (const id of inputs) {
    if (!isAbsolute(id)) continue;
    const file = id.split("?", 1)[0] ?? id;
    const path = relative(root, file).split(sep).join("/");
    if (paths.has(path) || path.split("/").includes("node_modules")) continue;
    if (installed.some((folder) => file.startsWith(folder))) continue;
    if (!(yield* fs.exists(file))) continue;
    if (path.startsWith("../") || isAbsolute(path))
      return yield* new SourceRefused({
        reason: `The build uses ${path} outside the site. Move it into the site or install it as a published package and rebuild.`,
      });
    return yield* excluded(path);
  }
});
