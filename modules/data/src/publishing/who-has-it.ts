import { Call, Database, staffRefusal, type Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import { titlesOf } from "../titles/title.ts";
import type { EntryName } from "./draft.ts";

interface Address {
  readonly field: string;
  readonly language: string;
  readonly slug: string;
}

/** Another entry that has one of these addresses, or had it before. */
export const findOwner = Effect.fnUntraced(function* (
  { collection, id }: EntryName,
  addresses: readonly Address[],
) {
  const { sql } = yield* Database;
  const wanted = JSON.stringify(
    addresses.map(({ field, language, slug }) => [field, language, slug]),
  );
  const [owner] = yield* sql<{ entry: string; slug: string }>`SELECT entry, slug
    FROM pakshi_addresses WHERE collection = ${collection} AND entry <> ${id}
      AND EXISTS (SELECT 1 FROM json_each(${wanted}) WHERE value ->> 0 = field
        AND value ->> 2 = slug AND (value ->> 1 = language OR '' IN (value ->> 1, language)))
    LIMIT 1`;
  return owner;
});

/** Names the entry that has the address, so that staff know where to free it. */
export const whoHasIt = Effect.fnUntraced(function* (
  entry: EntryName,
  addresses: readonly Address[],
  refusal: Refusal,
) {
  const { collection } = entry;
  const { languages } = (yield* Call).release.definition;
  const owner = yield* findOwner(entry, addresses);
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
