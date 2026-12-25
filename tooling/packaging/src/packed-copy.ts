import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * Packs the package in `source` as npm would get it, and installs it in a new folder outside this
 * workspace. `neighbours` are the packages that the folder also has, as a real project would. The
 * folder is gone once the caller is done with it, with `await using`.
 */
export async function installPacked(source: string, neighbours: readonly string[]) {
  const project = await mkdtemp(join(tmpdir(), "pakshi-packed-"));
  await run("pnpm", ["pack", "--pack-destination", project], { cwd: source });
  const [archive = ""] = await readdir(project);
  await run("tar", ["-xf", archive], { cwd: project });
  const { name }: { name: string } = JSON.parse(
    await readFile(join(project, "package/package.json"), "utf8"),
  );
  const installed = join(project, "node_modules", name);
  await mkdir(dirname(installed), { recursive: true });
  await rename(join(project, "package"), installed);
  for (const neighbour of neighbours) {
    const link = join(project, "node_modules", neighbour);
    await mkdir(dirname(link), { recursive: true });
    await symlink(join(source, "node_modules", neighbour), link);
  }
  const remove = () => rm(project, { recursive: true });
  return { project, installed, [Symbol.asyncDispose]: remove };
}

/** Every module outside the package that its code or its types name, by the package it is in. */
export async function namedPackages(installed: string) {
  const files = (await readdir(installed)).filter((file) => /\.(?:js|d\.ts)$/u.test(file));
  const texts = await Promise.all(files.map((file) => readFile(join(installed, file), "utf8")));
  const imports =
    /^(?:import|export) [^"=]*from "([^"]+)"|^import "([^"]+)"|\bimport\("([^"]+)"\)/gmu;
  const names = texts
    .flatMap((text) => Array.from(text.matchAll(imports), ([, ...paths]) => paths.join("")))
    .filter((path) => !/^[.#]/u.test(path))
    .map((path) =>
      path
        .split("/")
        .slice(0, path.startsWith("@") ? 2 : 1)
        .join("/"),
    );
  return [...new Set(names)].toSorted();
}
