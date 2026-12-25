import { Call, Database, staffRefusal, type Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import { titlesOf } from "../titles/title.ts";
import type { Address } from "./addresses.ts";
import type { EntryName } from "./draft.ts";

/** Finds the addresses that another entry has, or had before, and says whose they are. */
export const findOwners = Effect.fnUntraced(function* (
  collection: string,
  addresses: readonly Address[],
) {
  const { sql } = yield* Database;
  return yield* sql<{ wantedBy: string; entry: string; slug: string }>`
    SELECT w.value ->> 'entry' AS "wantedBy", a.entry, a.slug
    FROM json_each(${JSON.stringify(addresses)}) w CROSS JOIN pakshi_addresses a
    ON a.collection = ${collection} AND a.key = w.value ->> 'key'
      AND a.slug = w.value ->> 'slug' AND a.entry <> w.value ->> 'entry'
      AND (a.language = w.value ->> 'language' OR '' IN (a.language, w.value ->> 'language'))`;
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
  const all = yield* (yield* Collections).all;
  const [found] = yield* titlesOf(all, [{ to: collection, id: owner.entry }], languages[0]);
  const { code, fields = [] } = refusal;
  return staffRefusal(
    code,
    found
      ? {
          en: `"${found.title}" has the address "${owner.slug}", or had it before. Choose another one, or free it there.`,
          fr: `« ${found.title} » a l'adresse « ${owner.slug} », ou l'a eue avant. Choisissez-en une autre, ou libérez-la là-bas.`,
        }
      : {
          en: `Something that was deleted had the address "${owner.slug}". Choose another one.`,
          fr: `Quelque chose de supprimé avait l'adresse « ${owner.slug} ». Choisissez-en une autre.`,
        },
    { collection, fields },
  );
});
