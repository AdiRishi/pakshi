import { deployerKeyMinutes } from "@repo/definition/hosting";
import { backupCalls, databaseCalls } from "@repo/deploy";
import * as Effect from "effect/Effect";

import type { Door } from "../local-site.ts";

/** What the Cloud site gives for a project's Runtime works for 15 minutes, so longer work asks again. */
export const renewed = <E, R>(open: Effect.Effect<Door, E, R>) =>
  Effect.cachedWithTTL(open, `${deployerKeyMinutes} minutes`);

/** What a backup and a restore ask the Runtime of a project. */
export const openBackupCalls = Effect.fnUntraced(function* <E, R>(open: Effect.Effect<Door, E, R>) {
  const door = yield* renewed(open);
  const { url } = yield* door;
  const runtime = {
    who: "Pakshi's Runtime",
    url,
    headers: Effect.map(door, ({ headers }) => headers),
  };
  return { ...backupCalls(runtime), askDatabase: databaseCalls(runtime).askDatabase };
});
