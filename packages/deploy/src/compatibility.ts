import { isDeepStrictEqual } from "node:util";

import { releaseRevision, installationSettings } from "@repo/module-plan";
import type { ReleaseBuild } from "@repo/release-format";

export function checkCompatibility(current: ReleaseBuild, next: ReleaseBuild) {
  if (!isDeepStrictEqual(installationSettings(current.config), installationSettings(next.config))) {
    throw new Error(
      "The selected build requires a different module configuration. Keep the live Runtime configuration to publish or roll back site code.",
    );
  }
}

function removedField(current: ReleaseBuild, next: ReleaseBuild) {
  for (const area of ["data", "content"] as const) {
    const before = current.config[area]?.collections;
    const after = next.config[area]?.collections;
    if (!before || !after) continue;
    for (const [name, definition] of Object.entries(before)) {
      const candidate = after[name];
      if (!candidate) return area + "." + name;
      const field = Object.keys(definition.fields).find(
        (key) => !Object.hasOwn(candidate.fields, key),
      );
      if (field) return [area, name, field].join(".");
      if ("managed" in definition && definition.managed) {
        const managed = "managed" in candidate && candidate.managed;
        const missing = Object.keys(definition.managed).find(
          (key) => !managed || !Object.hasOwn(managed, key),
        );
        if (missing) return [area, name, missing].join(".");
      }
    }
  }
}

export async function prepareSchema(
  send: typeof fetch,
  staff: string,
  headers: Record<string, string>,
  previous: ReleaseBuild | undefined,
  build: ReleaseBuild,
  selected?: string,
) {
  if (!previous && !build.config.callbacks) return selected;
  const revision = await releaseRevision(build.config);
  if (revision.id === selected) return selected;
  if (
    !selected &&
    previous &&
    !build.config.callbacks &&
    (await releaseRevision(previous.config)).id === revision.id
  )
    return;
  const removed = previous && removedField(previous, build);
  const url = new URL("schema/prepare", staff);
  if (removed) url.searchParams.set("existing", "1");
  const response = await send(url, {
    method: "POST",
    headers,
    body: revision.definition,
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 404)
    throw new Error("Upgrade the Runtime before publishing collection or callback changes.");
  if (response.status === 409 && removed)
    throw new Error(`${removed} disappeared. Keep the field or roll back to an installed schema.`);
  if (response.status === 400)
    throw new Error(`Cannot publish this release. ${await response.text()}`);
  if (!response.ok || (await response.text()) !== revision.id)
    throw new Error("The Runtime did not confirm the selected release definitions.");
  return revision.id;
}
