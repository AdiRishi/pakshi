import {
  deployerKeyMinutes,
  type DeployerPurpose,
  deployersFolder,
  isOldDeployerFile,
  newDeployerKey,
} from "@repo/definition/hosting";
import {
  aboutRuntime,
  databaseCalls,
  deploymentCalls,
  orderHeaders,
  runtimeAsker,
} from "@repo/deploy/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { deleteObject, listObjects, readObject, writeObject } from "../account/bucket.ts";
import { folderOf } from "../builds/store.ts";
import { type Project, studioAddress } from "../platform.ts";

/**
 * A key with which a project's Runtime takes orders for 15 minutes. Its file is in the project's
 * folder of the bucket with all builds, where only the platform writes.
 */
export const keyFor = Effect.fnUntraced(function* (
  project: Project,
  purpose: DeployerPurpose,
  /** Each line names a record whose removal ends this key. Internal keys have none. */
  holders: readonly string[] = [],
) {
  const now = yield* Clock.currentTimeMillis;
  const { key, file } = yield* Effect.promise(() => newDeployerKey(now, purpose));
  const folder = folderOf(project);
  yield* writeObject(folder + file, new TextEncoder().encode(holders.join("\n")));
  const old = (yield* listObjects(folder + deployersFolder)).filter((one) =>
    isOldDeployerFile(deployersFolder + one.key, now),
  );
  yield* Effect.forEach(old, (one) => deleteObject(folder + deployersFolder + one.key), {
    concurrency: 6,
    discard: true,
  });
  return Redacted.make(key);
});

/** Ends keys issued under any of the withdrawn permissions or accounts. */
export const closeDoors = Effect.fnUntraced(function* (
  project: Project,
  withdrawn: readonly string[],
) {
  const folder = folderOf(project) + deployersFolder;
  yield* Effect.forEach(
    yield* listObjects(folder),
    Effect.fnUntraced(function* ({ key, size }) {
      if (!size) return;
      const file = yield* readObject(folder + key);
      if (
        file &&
        new TextDecoder()
          .decode(file.bytes)
          .split("\n")
          .some((id) => withdrawn.includes(id))
      )
        yield* deleteObject(folder + key);
    }),
    { concurrency: 6, discard: true },
  );
});

/**
 * Opens the deployment API of a project's Runtime. `version` is one that the site's object has, also
 * if visitors don't get it yet. Without it, the one that visitors get answers.
 */
export const openRuntime = Effect.fnUntraced(function* (project: Project) {
  const key = yield* Effect.cachedWithTTL(
    keyFor(project, "everything"),
    `${deployerKeyMinutes} minutes`,
  );
  const url = yield* studioAddress(project);
  return (version?: string) => {
    const door = {
      who: version === undefined ? "Pakshi's Runtime" : "The new version of Pakshi's Runtime",
      url,
      headers: Effect.map(key, (current) => orderHeaders(current, version)),
    };
    const asker = runtimeAsker(door);
    return {
      ...deploymentCalls(asker),
      ...databaseCalls(door),
      about: aboutRuntime(asker),
    };
  };
});
export type OpenRuntime = Effect.Success<ReturnType<typeof openRuntime>>;
export type RuntimeClient = ReturnType<OpenRuntime>;
