import { job } from "@repo/module/contract";
import { Call, Database, Jobs, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { staysOnline } from "../schema/tables.ts";
import { forStaff } from "../texts/staff/index.ts";
import { saveAll } from "../writing/parts.ts";
import { findContent, findEntry, type SavedEntry, unchanged } from "./draft.ts";
import { unpublish } from "./unpublish.ts";

/** Takes an entry offline whose time is over. */
export const unpublishJob = job("data.unpublish", {
  collection: Schema.String,
  id: Schema.String,
  at: Schema.Int,
});

/** Chooses when an entry goes offline by itself, or with `null` that it doesn't. */
export const takeOfflineAt = Effect.fn("data.takeOfflineAt")(function* ({
  at,
  ...name
}: SavedEntry & { readonly at: number | null }) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const { name: collection } = yield* findContent(name.collection);
  const { id } = name;
  if (at !== null && !(at > (yield* Clock.currentTimeMillis)))
    return yield* staffRefusal("invalid", forStaff.said("publish.offlinePassed"), { collection });
  const by = at === null ? null : (staff?.name ?? null);
  // An earlier job finds that this is another time.
  const saved =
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
    (yield* unchanged)(name, name.revision),
    sql`UPDATE pakshi_entries SET offline_at = ${at}, offline_by = ${by}, revision = ${crypto.randomUUID()}
      WHERE collection = ${collection} AND id = ${id}`,
    ...saved,
  ]);
});

export const unpublishDue = Effect.fnUntraced(function* ({
  collection,
  id,
  at,
}: typeof unpublishJob.payloadSchema.Type) {
  const { sql } = yield* Database;
  const entry = yield* findEntry({ collection, id }).pipe(
    Effect.catchTag("Refusal", () => Effect.undefined),
  );
  if (entry?.offline_at !== at) return;
  const { live, revision } = entry;
  const languages = Object.keys(live);
  if (languages.length) yield* unpublish({ collection, id, languages, revision, isOver: true });
  else
    yield* sql`UPDATE pakshi_entries SET ${sql.literal(staysOnline)}, revision = ${crypto.randomUUID()}
      WHERE collection = ${collection} AND id = ${id} AND offline_at = ${at}`;
});
