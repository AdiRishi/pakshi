import { Call, Database, staffRefusal, type Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Collections } from "../schema/collections.ts";
import { forStaff } from "../texts/staff/index.ts";
import { titlesOf } from "../titles/title.ts";
import type { Address } from "./addresses.ts";
import type { EntryName } from "./draft.ts";

const readOwners = rowsOf(
  Schema.Struct({ wantedBy: Schema.String, entry: Schema.String, slug: Schema.String }),
);

/** Finds the addresses that another entry has, or had before, and says whose they are. */
export const findOwners = Effect.fnUntraced(function* (
  collection: string,
  addresses: readonly Address[],
) {
  const { sql } = yield* Database;
  return yield* readOwners(sql`
    SELECT w.value ->> 'entry' AS "wantedBy", a.entry, a.slug
    FROM json_each(${JSON.stringify(addresses)}) w CROSS JOIN pakshi_addresses a
    ON a.collection = ${collection} AND a.key = w.value ->> 'key'
      AND a.slug = w.value ->> 'slug' AND a.entry <> w.value ->> 'entry'
      AND (a.language = w.value ->> 'language' OR '' IN (a.language, w.value ->> 'language'))`);
});

/** Names the entry that has the address, so that staff know where to free it. */
export const whoHasIt = Effect.fnUntraced(function* (
  { collection }: Pick<EntryName, "collection">,
  addresses: readonly Address[],
  refusal: Refusal,
) {
  const { languages } = (yield* Call).release.definition;
  const [owner] = yield* findOwners(collection, addresses);
  if (!owner) return refusal;
  const collections = yield* (yield* Collections).forStaff;
  const [found] = yield* titlesOf(collections, [{ to: collection, id: owner.entry }], languages[0]);
  const { code, fields = [] } = refusal;
  return staffRefusal(
    code,
    found
      ? forStaff.said("address.takenBy", { title: found.title, slug: owner.slug })
      : forStaff.said("address.takenByDeleted", { slug: owner.slug }),
    { collection, fields },
  );
});
