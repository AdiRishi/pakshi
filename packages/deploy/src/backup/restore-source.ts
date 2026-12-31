import * as Effect from "effect/Effect";

import type { BackupCalls } from "../site/asking/runtime-client.ts";
import { type KnownError, RestoreRefused } from "./errors.ts";
import type { OpenedBackup } from "./restore.ts";

type Source = Pick<
  OpenedBackup["about"],
  | "account"
  | "site"
  | "source"
  | "staffRevision"
  | "accessRevision"
  | "blockRevision"
  | "hasPeople"
  | "files"
  | "missing"
>;
type Current = Effect.Success<BackupCalls<never, never>["restoreSource"]>;

export type ReadRestoreSource<E, R> = (source: Source) => Effect.Effect<Current, E, R>;

const changed = (before: readonly string[], after: readonly string[]) =>
  new Set(before).symmetricDifference(new Set(after)).size > 0;

/** Check the same source before copying data and again before letting visitors in. */
export const checkRestoreSource = Effect.fnUntraced(function* <E extends KnownError, R>(
  backup: Source,
  read: ReadRestoreSource<E, R>,
) {
  const { site, source, staffRevision, accessRevision, hasPeople, files, missing } = backup;
  const hasFiles = files > 0 || missing.length > 0;
  if (staffRevision === null && accessRevision === null && !hasPeople && !hasFiles)
    return { erased: { accounts: [], files: [] }, recheck: Effect.void };
  if (!source?.trim())
    return yield* new RestoreRefused({
      reason: `This backup doesn't identify the original site. Make a new backup of ${site} so Pakshi can check erasures and access.`,
    });

  const current = Effect.gen(function* () {
    const found = yield* read(backup).pipe(
      Effect.mapError(
        ({ message }) =>
          new RestoreRefused({
            reason: `Pakshi couldn't check erasures and access on ${site}. Check access to the original site and retry the restore. ${message}`,
          }),
      ),
    );
    if (found.source !== source)
      return yield* new RestoreRefused({
        reason: `Pakshi couldn't match ${site} to the source of this backup. Check the original site and use a backup from that site before going online.`,
      });
    if (hasPeople && found.blockRevision === undefined)
      return yield* new RestoreRefused({
        reason: `Pakshi couldn't check account blocks on ${site}. Update the Runtime on the original site and retry the restore.`,
      });
    const staffChanged = staffRevision !== null && found.staffRevision !== staffRevision;
    const blocksChanged = hasPeople && found.blockRevision !== backup.blockRevision;
    if (staffChanged || blocksChanged || found.accessRevision !== accessRevision)
      return yield* new RestoreRefused({
        reason: `${staffChanged ? "Staff" : "Account"} access on ${site} has changed since this backup. Keep the destination private. Pause writes on ${site}, make a new backup and restore it into an empty site. Keep writes paused until the new site is live.`,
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
