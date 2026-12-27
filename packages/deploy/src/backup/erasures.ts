import * as Effect from "effect/Effect";

import type { BackupCalls } from "../site/asking/runtime-client.ts";
import { type KnownError, RestoreRefused } from "./errors.ts";
import type { Backup } from "./folder.ts";

type Source = Pick<Backup, "account" | "site" | "source" | "hasPeople" | "files" | "missing">;
type Current = Effect.Success<BackupCalls<never, never>["erased"]>;

export type ReadErasures<E, R> = (source: Source) => Effect.Effect<Current, E, R>;

const changed = (before: readonly string[], after: readonly string[]) =>
  new Set(before).symmetricDifference(new Set(after)).size > 0;

/** Check the same source before copying data and again before letting visitors in. */
export const checkErasures = Effect.fnUntraced(function* <E extends KnownError, R>(
  backup: Source,
  read: ReadErasures<E, R>,
) {
  const { site, source, hasPeople, files, missing } = backup;
  const hasFiles = files > 0 || missing.length > 0;
  if (!hasPeople && !hasFiles) return { erased: { accounts: [], files: [] }, recheck: Effect.void };
  if (!source?.trim())
    return yield* new RestoreRefused({
      reason: `This backup doesn't identify the original site. Make a new backup of ${site} so Pakshi can check which people and files were erased.`,
    });

  const current = Effect.gen(function* () {
    const found = yield* read(backup).pipe(
      Effect.mapError(
        ({ message }) =>
          new RestoreRefused({
            reason: `Pakshi couldn't check erasures on ${site}. Check access to the original site and retry the restore. ${message}`,
          }),
      ),
    );
    if (found.source !== source)
      return yield* new RestoreRefused({
        reason: `Pakshi couldn't match ${site} to the source of this backup. Check the original site and use a backup from that site before going online.`,
      });
    return found;
  });

  const erased = yield* current;
  const recheck = Effect.gen(function* () {
    const latest = yield* current;
    if (
      (hasPeople && changed(erased.accounts, latest.accounts)) ||
      (hasFiles && changed(erased.files, latest.files))
    )
      return yield* new RestoreRefused({
        reason: `Erasures on ${site} changed during the restore. Keep the destination private, pause writes on the original site and run the restore again.`,
      });
  });
  return { erased, recheck };
});
