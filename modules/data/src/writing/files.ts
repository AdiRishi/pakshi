import { addressesIn, canNameFiles, namedFiles, type Stored } from "@repo/fields";
import { Files } from "@repo/files";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { Collection, StoredField } from "../schema/layout.ts";

/** Whether a value of this field can name a file, also by an address in a text. */
export const namesFiles = ({ key, field }: Pick<StoredField, "key" | "field">) =>
  canNameFiles(key) || (field.kind === "text" && field.format === "url");

/**
 * Says which files a record uses, so that nobody deletes them. Each value is an owner of its own,
 * because a change names only the values that it changes.
 */
export const useFiles = Effect.fnUntraced(function* (
  { name, fields }: Collection,
  id: string,
  values: Stored,
) {
  const files = yield* Files;
  const webAddresses = new Set(
    [...fields.values()].flatMap(({ key, field }) =>
      field.kind === "text" && field.format === "url" ? [key] : [],
    ),
  );
  return Object.entries(values).flatMap(([key, value]): readonly Statement<object>[] =>
    canNameFiles(key) || webAddresses.has(key)
      ? files.use(
          { collection: name, id: `${id}/${key}` },
          namedFiles({ [key]: value }),
          addressesIn({ [key]: value }),
        )
      : [],
  );
});
