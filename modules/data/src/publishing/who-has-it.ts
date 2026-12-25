import { Call, Database, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import { titlesOf } from "../titles/title.ts";
import type { ToPublish } from "./publish.ts";

/** Names the entry that has the address, so that staff know where to free it. */
export const whoHasIt = Effect.fnUntraced(function* (
  { collection, id }: ToPublish,
  addresses: readonly {
    readonly field: string;
    readonly language: string;
    readonly slug: string;
  }[],
  refusal: Refusal,
) {
  const { sql } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const wanted = JSON.stringify(
    addresses.map(({ field, language, slug }) => [field, language, slug]),
  );
  const [owner] = yield* sql<{ entry: string; slug: string }>`SELECT entry, slug
    FROM pakshi_addresses WHERE collection = ${collection} AND entry <> ${id}
      AND (field, language, slug) IN
        (SELECT value ->> 0, value ->> 1, value ->> 2 FROM json_each(${wanted})) LIMIT 1`;
  if (!owner) return refusal;
  const all = yield* (yield* Collections).all;
  const [found] = yield* titlesOf(all, [{ to: collection, id: owner.entry }], languages[0]);
  const { code, fields = [] } = refusal;
  return new Refusal({
    code,
    collection,
    fields,
    message: found
      ? `"${found.title}" has the address "${owner.slug}", or had it before. Choose another one, or free it there.`
      : `Something that was deleted had the address "${owner.slug}". Choose another one.`,
  });
});
