import { isDeepStrictEqual } from "node:util";

import { moduleNames, releaseId } from "@repo/module-plan";
import type { ReleaseBuild } from "@repo/release-format";

export function checkCompatibility(current: ReleaseBuild, next: ReleaseBuild) {
  if (!isDeepStrictEqual(moduleNames(current.config), moduleNames(next.config))) {
    throw new Error(
      "The selected build needs different modules. Keep the installed ones to publish or roll back site code.",
    );
  }
}

/**
 * Has the Runtime check, migrate for and save this release. Returns its ID. Only a rollback may
 * hide values that the live release shows.
 */
export async function prepareRelease(
  send: typeof fetch,
  staff: string,
  headers: Record<string, string>,
  { build, rollback }: { build: ReleaseBuild; rollback: boolean },
) {
  const { id, definition } = await releaseId(build.config);
  const response = await send(new URL("schema/prepare" + (rollback ? "?rollback" : ""), staff), {
    method: "POST",
    headers,
    body: definition,
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 400)
    throw new Error(`Cannot publish this release. ${await response.text()}`);
  if (!response.ok || (await response.text()) !== id)
    throw new Error("The Runtime did not confirm the selected release.");
  return id;
}
