import type { EntryName } from "@repo/data/contract";
import { Call, Database, Jobs } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { putOnList, selectNames } from "./waiting.ts";
import { workJob } from "./work.ts";

/** Puts every entry that changes on the list, in the same transaction as the change. */
export const followChanges = Effect.fnUntraced(function* ({
  entries,
}: {
  readonly entries: readonly EntryName[];
}) {
  const { sql } = yield* Database;
  yield* putOnList(sql, selectNames(sql, entries));
  // The release that is live has no search. An earlier one can come back and find the list.
  if (!(yield* Call).release.definition.search) return;
  yield* yield* (yield* Jobs).save(workJob, {}, { key: "changes" });
});
