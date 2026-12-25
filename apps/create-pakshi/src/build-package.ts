// Makes `dist`, which is what gets published: the program, and what a new site is copied from.
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Manifest } from "./manifest.ts";

const starter = "node_modules/@example/starter";
const template = "dist/template";

for (const file of ["src", "tests", "AGENTS.md", "tsconfig.json", "vite.config.ts"])
  await cp(join(starter, file), join(template, file), { recursive: true });
// npm leaves a .gitignore out of a package.
await cp(join(starter, ".gitignore"), join(template, "gitignore"));

const readManifest = async (folder: string): Promise<Manifest> =>
  JSON.parse(await readFile(join(folder, "package.json"), "utf8"));

/** The versions that the starter was tested with. The workspace writes them as `catalog:`. */
const installed = async (dependencies: Manifest["dependencies"]) =>
  Object.fromEntries(
    await Promise.all(
      Object.keys(dependencies).map(async (name) => {
        const { version } = await readManifest(join(starter, "node_modules", name));
        return [name, version] as const;
      }),
    ),
  );

const site = await readManifest(starter);
const newSite: Manifest = {
  ...site,
  dependencies: await installed(site.dependencies),
  devDependencies: await installed(site.devDependencies),
};
await writeFile(join(template, "package.json"), JSON.stringify(newSite));

// Without the packages that only exist in this workspace.
const own: Partial<Manifest> = await readManifest(".");
const published = {
  ...own,
  bin: "./index.js",
  scripts: undefined,
  devDependencies: undefined,
  publishConfig: undefined,
};
await writeFile("dist/package.json", `${JSON.stringify(published, null, 2)}\n`);
await cp("README.md", "dist/README.md");
await cp("../../LICENSE", "dist/LICENSE");
