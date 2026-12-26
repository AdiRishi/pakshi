import { exportObject, siteObjectClass } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { findObjectNamespace } from "./account/scripts.ts";
import { scriptsOf } from "./deploy/look.ts";
import { openLive } from "./live-runtime.ts";
import { Later, ProjectRefused } from "./outcome.ts";
import type { Project } from "./platform.ts";
import { listSecrets } from "./secrets.ts";

/**
 * What a command has to know before it copies a project. This changes nothing. The files go
 * between the command and the project's Runtime, with what `openDoor` gives.
 */
export const planBackup = Effect.fn("planBackup")(function* (project: Project) {
  const { site } = yield* openLive(project);
  if (!site)
    return yield* new ProjectRefused({
      reason: `${project.name} isn't online, so it can't be copied.`,
    });
  return {
    release: site.release,
    /** Only their names. */
    secrets: yield* listSecrets(project),
  };
});

/**
 * Cloudflare's own copy of the project's database at a bookmark, as the bytes of a ZIP. The project
 * doesn't notice it, however large it is. Cloudflare has a moment about two minutes after it was,
 * and starts ten of these a minute for the whole account.
 */
export const exportDatabase = Effect.fn("exportDatabase")(function* (
  project: Project,
  bookmark: string,
) {
  yield* openLive(project);
  const { runtime } = yield* scriptsOf(project);
  const namespace = yield* findObjectNamespace(runtime, siteObjectClass);
  if (namespace === null)
    return yield* new ProjectRefused({ reason: `${project.name} has no database yet.` });
  const copy = yield* exportObject(namespace, bookmark);
  if (!copy)
    return yield* new Later({ reason: "Cloudflare doesn't have this moment in its own copy yet." });
  return { body: Stream.toReadableStream(copy.stream) };
});
