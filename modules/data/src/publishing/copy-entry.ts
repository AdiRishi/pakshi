import { keyOf } from "@repo/fields";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Collection } from "../schema/layout.ts";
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
  const copy = copyValues(collection);
  const copied: Draft = {
    shared: copy(draft.shared),
    languages: Object.fromEntries(
      Object.entries(draft.languages).map(([language, values]) => [language, copy(values)]),
    ),
    seo: {},
  };
  yield* storeDrafts(collection, [{ id, draft: copied }]);
});

type Values = Draft["shared"];

const copyValues = ({ definition }: Collection) => {
  const kinds = new Map(
    Object.entries(definition.fields).map(([name, field]) => [keyOf(name, field), field.kind]),
  );
  return (values: Values): Values =>
    Object.fromEntries(
      Object.entries(values).flatMap(
        ([key, value]): readonly (readonly [string, Schema.Json])[] => {
          const kind = kinds.get(key);
          if (kind === "slug") return [];
          return [[key, kind === "list" ? withNewIds(value) : value]];
        },
      ),
    );
};

const readItems = Schema.decodeUnknownSync(Schema.Array(Schema.Record(Schema.String, Schema.Json)));
const withNewIds = (items: Schema.Json) =>
  readItems(items).map((item) => ({ ...item, id: crypto.randomUUID() }));
