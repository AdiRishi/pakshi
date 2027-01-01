import type { EntryName } from "@repo/data/contract";
import { Call, Database, Jobs } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { liveRelease } from "../live.ts";
import { SearchIndex } from "./search-index.ts";
import { update } from "./update.ts";
import { workJob } from "./work.ts";

export const followChanges = Effect.fnUntraced(function* ({
  entries,
}: {
  readonly entries: readonly EntryName[];
}) {
  const release = yield* liveRelease;
  if (!release) return;
  const { search } = release.definition;
  const { sql } = yield* Database;
  if (!search) {
    const retained = yield* sql`UPDATE pakshi_search_made_for SET what = '' RETURNING singleton`;
    if (!retained.length) return;
  }
  for (const [collection, changed] of Map.groupBy(entries, (one) => one.collection)) {
    yield* update(
      collection,
      changed.map((one) => one.id),
    ).pipe(Effect.updateService(Call, (call) => ({ ...call, release })));
  }
  const index = yield* SearchIndex;
  if (!index) return;
  // Replacing an active job would also replace its retry if the upload fails.
  const wake = yield* (yield* Jobs).save(workJob, {}, { key: "changes" });
  yield* index.writer.withPermitsIfAvailable(1)(wake);
});
