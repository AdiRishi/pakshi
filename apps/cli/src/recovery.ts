import { openBackup } from "@repo/deploy";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

export const outsideServices =
  "Recovery doesn't reverse payments, recall messages or cancel shipments. Check with each service before repeating any action.";

export const openForRestore = Effect.fnUntraced(function* (folder: string, name: string) {
  const backup = yield* openBackup(folder);
  const at = DateTime.formatIso(DateTime.makeUnsafe(backup.about.takenAt));
  yield* Console.error(
    `The UTC cutoff for ${name} is ${at}. Later changes stay on the original site and won't appear in the copy.\n${outsideServices}`,
  );
  return backup;
});
