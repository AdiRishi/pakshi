import { cp, mkdir, readdir, rm, symlink } from "node:fs/promises";
import { join } from "node:path";

export async function copySiteInto(
  workspace: string,
  source: string,
  packagesOf: string,
  site: string,
) {
  await cp(join(workspace, source), site, {
    recursive: true,
    filter: (path) => !/\/(?:node_modules|\.\w+)$/u.test(path),
  });
  // A folder of its own, because Vite keeps its cache there.
  const installed = join(workspace, packagesOf, "node_modules");
  await mkdir(join(site, "node_modules"));
  const packages = (await readdir(installed)).filter((name) => name !== ".vite");
  await Promise.all(
    packages.map((name) => symlink(join(installed, name), join(site, "node_modules", name))),
  );
}

/** A link to the workspace SDK makes the build depend on source outside the site. */
export async function installStarter(workspace: string, folder: string) {
  await copySiteInto(workspace, "apps/create-pakshi/dist/template", "examples/starter", folder);
  const installed = join(folder, "node_modules/pakshi");
  await rm(installed);
  await cp(join(workspace, "packages/pakshi/dist"), installed, { recursive: true });
  await symlink(join(workspace, "packages/pakshi/node_modules"), join(installed, "node_modules"));
}
