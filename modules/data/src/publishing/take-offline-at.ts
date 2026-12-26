import { call } from "@repo/module/contract";
import { Call, Database, Jobs, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { staysOnline } from "../schema/tables.ts";
import { forStaff } from "../texts/staff/index.ts";
import { saveAll } from "../writing/parts.ts";
import { findContent, findEntry, type EntryName } from "./draft.ts";
import { unpublish } from "./unpublish.ts";

/** Takes an entry offline whose time is over. */
export const unpublishJob = call("data.unpublish", {
  input: { collection: Schema.String, id: Schema.String, at: Schema.Int },
  output: Schema.Void,
});

/** Chooses when an entry goes offline by itself, or with `null` that it doesn't. */
export const takeOfflineAt = Effect.fn("data.takeOfflineAt")(function* ({
  at,
  ...name
}: EntryName & { readonly at: number | null }) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const { name: collection } = yield* findContent(name.collection);
  const { id } = yield* findEntry(name);
  if (at !== null && !(at > (yield* Clock.currentTimeMillis)))
    return yield* staffRefusal("invalid", forStaff.said("publish.offlinePassed"), { collection });
  const by = at === null ? null : (staff?.name ?? null);
  // An earlier job finds that this is another time.
  const job =
    at === null
      ? []
      : [
          yield* (yield* Jobs).save(
            unpublishJob,
            { collection, id, at },
            { key: `${collection}/${id}/offline`, at: new Date(at) },
          ),
        ];
  yield* saveAll([
    sql`UPDATE pakshi_entries SET offline_at = ${at}, offline_by = ${by}
      WHERE collection = ${collection} AND id = ${id}`,
    ...job,
  ]);
});

export const unpublishDue = Effect.fnUntraced(function* ({
  collection,
  id,
  at,
}: typeof unpublishJob.payloadSchema.Type) {
  const { sql } = yield* Database;
  const [due] = yield* sql`SELECT 1 FROM pakshi_entries
    WHERE collection = ${collection} AND id = ${id} AND offline_at = ${at} AND deleted_at IS NULL`;
  // It was deleted, taken offline or kept there. This job can also arrive twice.
  if (!due) return;
  const { live } = yield* findEntry({ collection, id });
  const languages = Object.keys(live);
  if (languages.length) yield* unpublish({ collection, id, languages, isOver: true });
  else
    yield* sql`UPDATE pakshi_entries SET ${sql.literal(staysOnline)}
      WHERE collection = ${collection} AND id = ${id}`;
});
