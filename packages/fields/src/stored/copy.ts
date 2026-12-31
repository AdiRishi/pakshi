import type { Fields } from "@repo/definition";
import * as Effect from "effect/Effect";

import { decode, filesIn } from "./decode.ts";
import { findFiles } from "./find-files.ts";
import type { Stored } from "./values.ts";

/** Keep the staff member's temporary download links separate from the person's data. */
export const copyValues = Effect.fnUntraced(function* (
  fields: Fields,
  rows: readonly Stored[],
  addresses: readonly string[],
  canReference?: Parameters<typeof decode>[2]["canReference"],
) {
  const uses = rows.flatMap((row) => filesIn(fields, row, true));
  const find = yield* findFiles(uses);
  const files = uses.flatMap((use) => {
    const file = find(use);
    return file ? [{ id: file.id, name: file.name, type: file.type, url: file.url }] : [];
  });
  const values = rows.map((row) =>
    decode(
      fields,
      row,
      {
        withPrivate: true,
        whole: true,
        copyingFor: addresses,
        canReference,
        fileOf: (use) => {
          const file = find(use);
          return file && { ...file, url: `#files/${file.id}` };
        },
      },
      true,
    ),
  );
  return { values, files };
});
