import { Refused } from "@repo/cloud-contract";
import { fillSite, openBackup, report, secretsToSet, type SiteBuild } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { erasedSince } from "../erased.ts";
import { pack, upload } from "./deploy.ts";
import { openBackupCalls } from "./runtime.ts";
import type { CloudProject } from "./site.ts";
import { saveSource } from "./source/save.ts";
import { patiently, waitUntilDone, waitUntilLive } from "./wait.ts";

/**
 * Puts a backup into a project that has no data yet, and then the site online. It can stop anywhere,
 * and the same command goes on.
 */
export const restoreOnCloud = Effect.fnUntraced(function* <E, R>(
  project: CloudProject,
  buildSite: Effect.Effect<SiteBuild, E, R>,
  folder: string,
  confirm: string | null,
) {
  const { cloud, params } = project;
  // Before the build, which takes long, so that a wrong name or folder shows at once.
  yield* cloud.project.status({ params });
  const backup = yield* openBackup(folder);
  const { id, takenAt, workflows } = backup.about;
  const erased = yield* erasedSince(folder, confirm)(backup.about);
  const build = yield* upload(project, yield* Effect.flatMap(buildSite, pack));
  yield* report("Saving the source");
  const { commit, problem } = yield* saveSource(project, build);
  const secrets = yield* cloud.data.startRestore({
    params,
    payload: { build, backup: id, ...(commit !== null && { commit }) },
  });
  const { refused, restoring } = yield* waitUntilDone(project, build);
  if (refused?.build === build) return yield* new Refused(refused);
  if (!restoring)
    return yield* new Refused({
      reason: `Something else was wanted for ${project.name} while this command waited. Run it again.`,
    });

  const files = yield* fillSite(
    yield* openBackupCalls(patiently(cloud.data.openRestoreDoor({ params }))),
    backup,
    erased,
  );
  yield* cloud.data.finishRestore({ params });
  const { address, release } = yield* waitUntilLive(project, build);
  return {
    ...files,
    address,
    release,
    takenAt,
    workflows,
    sourceProblem: problem,
    missingSecrets: secretsToSet(backup, [...secrets.site, ...secrets.runtime]),
  };
});
