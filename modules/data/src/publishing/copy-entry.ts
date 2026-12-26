import { keyOfWords, withOtherIds } from "@repo/definition";
import { keyOf } from "@repo/fields";
import * as Effect from "effect/Effect";

import { fieldsOf, type Collection } from "../schema/layout.ts";
import { findContent, findEntry, storeDrafts, type Draft, type EntryName } from "./draft.ts";

/**
 * Makes a draft with what another entry says. It is an entry of its own, so the items of its lists
 * get new IDs, and it gets its own address when somebody publishes it.
 */
export const copyEntry = Effect.fn("data.copyEntry")(function* (
  original: EntryName,
  { id }: Pick<EntryName, "id">,
) {
  const collection = yield* findContent(original.collection);
  const { draft } = yield* findEntry(original);
  yield* storeDrafts(collection, [{ id, draft: copyDraft(collection, draft) }]);
});

/** What a copy starts with. `idOf` names its items, so that each language finds its words again. */
export function copyDraft(
  { definition }: Collection,
  { shared, languages }: Draft,
  idOf: (id: string) => string = newIds(),
): Draft {
  const fields = new Map(
    Object.entries(fieldsOf(definition)).map(([name, field]) => [keyOf(name, field), field]),
  );
  const copy = (values: Draft["shared"]): Draft["shared"] =>
    Object.fromEntries(
      Object.entries(values).flatMap(([key, value]) => {
        const field = fields.get(keyOfWords(key) ?? key);
        if (field?.kind === "slug") return [];
        return [[key, field ? withOtherIds(field, value, idOf, keyOf) : value]];
      }),
    );
  return {
    shared: copy(shared),
    languages: Object.fromEntries(
      Object.entries(languages).map(([language, values]) => [language, copy(values)]),
    ),
    seo: {},
  };
}

/** Gives each ID another one, and the same whenever it is asked again. */
export function newIds() {
  const known = new Map<string, string>();
  return (id: string) => {
    const other = known.get(id) ?? crypto.randomUUID();
    known.set(id, other);
    return other;
  };
}
