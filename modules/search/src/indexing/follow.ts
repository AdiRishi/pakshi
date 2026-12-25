import { PublishedChanges } from "@repo/data";
import { Call, Database, Jobs } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SearchIndex } from "./search-index.ts";
import { putOnList } from "./waiting.ts";
import { workJob } from "./work.ts";

/** Puts every entry that changes on the list, in the same batch as the change. */
export const followChanges = Layer.effect(
  PublishedChanges,
  Effect.gen(function* () {
    const { sql } = yield* Database;
    const { save } = yield* Jobs;
    const index = yield* SearchIndex;
    return Effect.fnUntraced(function* (entries) {
      // Nobody can work through the list, so it is made again once there is an index.
      if (!index) return [sql`DELETE FROM pakshi_search_made_for`];
      const listed = putOnList(sql, entries);
      // The release that is live has no search. An earlier one can come back and find the list.
      if (!(yield* Call).release.definition.search) return [listed];
      return [listed, yield* save(workJob, {}, { key: "changes" })];
    });
  }),
);
