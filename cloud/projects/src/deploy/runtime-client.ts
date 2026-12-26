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
  /** The account of whoever gets the key. `closeDoors` finds it there. */
  holder = "",
) {
  const now = yield* Clock.currentTimeMillis;
  const { key, file } = yield* Effect.promise(() => newDeployerKey(now, purpose));
  const folder = folderOf(project);
  yield* writeObject(folder + file, new TextEncoder().encode(holder));
  const old = (yield* listObjects(folder + deployersFolder)).filter((one) =>
    isOldDeployerFile(deployersFolder + one.key, now),
  );
  yield* Effect.forEach(old, (one) => deleteObject(folder + deployersFolder + one.key), {
    concurrency: 6,
    discard: true,
  });
  return Redacted.make(key);
});

/** Ends the keys that these accounts have got for a project, before their 15 minutes are over. */
export const closeDoors = Effect.fnUntraced(function* (
  project: Project,
  accounts: readonly string[],
) {
  const folder = folderOf(project) + deployersFolder;
  yield* Effect.forEach(
    yield* listObjects(folder),
    Effect.fnUntraced(function* ({ key, size }) {
      if (!size) return;
      const file = yield* readObject(folder + key);
      if (file && accounts.includes(new TextDecoder().decode(file.bytes)))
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
