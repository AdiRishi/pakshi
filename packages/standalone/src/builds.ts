import { createHash } from "node:crypto";

import { decodeBuild, encodeBuild, type ReleaseBuild } from "@repo/release-format";

import type { Host } from "./host.ts";

type Objects = Pick<Host, "readObject" | "writeObject">;

export async function saveBuild(objects: Objects, build: ReleaseBuild) {
  for (const { revision, bytes } of build.workflows ?? [])
    await objects.writeObject("workflows/" + revision, bytes);
  await objects.writeObject("builds/" + build.id, encodeBuild(build));
}

export async function loadBuild(objects: Objects, id: string) {
  const build = decodeBuild(await objects.readObject("builds/" + id));
  if (build.id !== id) throw new Error("The saved build does not match the requested ID.");
  return build;
}

/** Open workflow runs can need code from any earlier build. */
export async function loadWorkflow(objects: Objects, revision: string) {
  const bytes = await objects.readObject("workflows/" + revision);
  if (createHash("sha256").update(bytes).digest("hex") !== revision)
    throw new Error(`The saved workflow ${revision} has changed.`);
  return bytes;
}
