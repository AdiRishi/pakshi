import { filesIn, keyOf, type Stored } from "@repo/fields";
import { Files } from "@repo/files";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { fieldsOf, type Collection } from "../schema/layout.ts";

/** Says which files each field of a record uses, so that nobody deletes them. */
export const useFiles = Effect.fnUntraced(function* (
  collection: Collection,
  id: string,
  values: Stored,
) {
  const files = yield* Files;
  return Object.entries(fieldsOf(collection.definition)).flatMap(
    ([name, field]): readonly Statement<object>[] => {
      const key = keyOf(name, field);
      if (!canHoldFiles.has(field.kind) || !(key in values)) return [];
      const ids = filesIn({ [name]: field }, values).map((file) => file.id);
      return files.use(fileOwner(collection, id, name), [...new Set(ids)]);
    },
  );
});
/** Each field on its own, because a change names only the fields that it changes. */
export const fileOwner = ({ name }: Collection, id: string, field: string) => ({
  collection: name,
  id: `${id}/${field}`,
});
export const canHoldFiles = new Set(["image", "file", "transcript", "richText", "list", "blocks"]);
