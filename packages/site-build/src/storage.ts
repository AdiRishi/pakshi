import { mkdir, mkdtempDisposable, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  decodeBuild,
  encodeBuild,
  parseBuildId,
  sealBuild,
  type ReleaseBuild,
} from "@repo/release-format";

import { rejectLinks } from "./files.ts";

const builds = ".pakshi/builds";

export async function saveBuild(build: ReleaseBuild) {
  for (const directory of [".pakshi", builds]) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    rejectLinks(directory);
  }
  await using staging = await mkdtempDisposable(join(builds, ".staging-"));
  const artifact = join(staging.path, build.id);
  const pointer = join(staging.path, "current");
  await writeFile(artifact, encodeBuild(build), { mode: 0o400 });
  await writeFile(pointer, build.id, { mode: 0o600 });
  await rename(artifact, join(builds, build.id));
  await rename(pointer, join(builds, "current"));
}

export async function loadBuild(id?: string): Promise<ReleaseBuild> {
  try {
    if (id === undefined) {
      const pointer = join(builds, "current");
      rejectLinks(pointer);
      id = await readFile(pointer, "utf8");
    }
    const path = join(builds, parseBuildId(id));
    rejectLinks(path);
    const build = decodeBuild(await readFile(path));
    if (build.id !== id) throw new Error("Saved build does not match the requested ID.");
    return build;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new Error(
        id === undefined
          ? "No saved build. Run pnpm build first."
          : `Build ${id} is unavailable. Restore the saved build or review a new one.`,
      );
    }
    throw error;
  }
}

export async function restoreSource(build: ReleaseBuild, destination: string) {
  if (sealBuild(build).id !== build.id)
    throw new Error("The source does not match the requested build.");
  await mkdir(destination, { recursive: true, mode: 0o700 });
  if ((await readdir(destination)).length)
    throw new Error(`${destination} is not empty. Choose another folder.`);
  for (const { path, bytes } of build.source) {
    const file = join(destination, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes, { flag: "wx" });
  }
}
