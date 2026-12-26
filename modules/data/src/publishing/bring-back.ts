import { Files } from "@repo/files";
import { Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { staysOnline } from "../schema/tables.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findContent, type EntryName } from "./draft.ts";
import { ownerOf } from "./files.ts";

/** Makes a deleted entry a draft again. Its addresses are still its own. */
export const bringBackEntry = Effect.fn("data.bringBackEntry")(function* (entry: EntryName) {
  const { sql, batch } = yield* Database;
  const { name } = yield* findContent(entry.collection);
  const now = yield* Clock.currentTimeMillis;
  const [found] = yield* batch([
    sql`UPDATE pakshi_entries SET deleted_at = NULL, live = '{}',
      ${sql.literal(staysOnline)}, changed = '[]', rewritten = '[]', lacking = '[]', revision = ${crypto.randomUUID()},
      updated_at = ${now}, is_staffs = 1
    WHERE collection = ${name} AND id = ${entry.id} AND deleted_at IS NOT NULL RETURNING id`,
    ...(yield* Files).use(ownerOf.online(entry), []),
    ...(yield* Files).use(ownerOf.plan(entry), []),
  ]).pipe(Effect.catchTag("RuleBroken", Effect.die));
  if (!found.length)
    return yield* staffRefusal("not_found", forStaff.said("deleted.over"), { collection: name });
});
