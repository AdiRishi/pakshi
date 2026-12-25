import type { Fields, Json } from "@repo/definition";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { keyOf } from "../schema/layout.ts";
import type { Stored } from "../values/encode.ts";
import { textOf } from "../values/scalars.ts";

export interface Reference {
  readonly to: string;
  readonly id: string;
}

const readRows = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const rowsIn = (value: Json) => Option.getOrElse(readRows(value), () => []);

/** What some values point at, also inside lists and blocks. */
export const referencesIn = (fields: Fields, stored: Stored): readonly Reference[] =>
  Object.entries(fields).flatMap(([name, field]): readonly Reference[] => {
    const value = stored[keyOf(name, field)] ?? null;
    if (value === null) return [];
    switch (field.kind) {
      case "reference":
        return (Array.isArray(value) ? value : [value]).map((id) => ({
          to: field.to,
          id: textOf(id),
        }));
      case "list":
        return rowsIn(value).flatMap((item) => referencesIn(field.fields, item));
      case "blocks":
        return rowsIn(value).flatMap((item) =>
          referencesIn(field.types[textOf(item.type)] ?? {}, item),
        );
      default:
        return [];
    }
  });

/** Whether one of these fields can point at that collection. */
export const pointsInto = (fields: Fields, to: string): boolean =>
  Object.values(fields).some(
    (field) =>
      (field.kind === "reference" && field.to === to) ||
      (field.kind === "list" && pointsInto(field.fields, to)) ||
      (field.kind === "blocks" &&
        Object.values(field.types).some((inside) => pointsInto(inside, to))),
  );
