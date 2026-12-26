import type { FieldDefinition, Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import {
  itemsIn,
  keyOf,
  plainText,
  readText,
  readTranscript,
  type Stored,
  storedInside,
  textOf,
} from "@repo/fields";

import type { Collection } from "../schema/layout.ts";

/** A paragraph, or a line of subtitles with the second when it is said. */
export interface Line {
  readonly at: number | null;
  readonly text: string;
}

export interface FieldText {
  readonly field: string;
  readonly lines: readonly Line[];
}

const paragraphs = (text: string): readonly Line[] =>
  text.split("\n").map((paragraph) => ({ at: null, text: paragraph }));

/** What the fields of an item or a block say. Private ones stay out. */
const linesInside = (fields: Fields, values: Stored) =>
  Object.entries(fields).flatMap(([name, field]) =>
    "private" in field && field.private ? [] : linesIn(field, values[keyOf(name, field)] ?? null),
  );

function linesIn(field: FieldDefinition, value: Json): readonly Line[] {
  switch (field.kind) {
    case "text":
      return paragraphs(textOf(value));
    case "richText":
      return paragraphs(
        plainText(readText(value)?.[0] ?? null, ({ block, values }) =>
          linesInside(field.blocks?.[block] ?? {}, storedInside(values))
            .map(({ text }) => text)
            .filter(Boolean)
            .join("\n"),
        ),
      );
    case "transcript":
      return readTranscript(value)?.[1] ?? [];
    case "list":
    case "group":
    case "blocks":
      return itemsIn(field, value).flatMap(({ fields, values }) => linesInside(fields, values));
    default:
      return [];
  }
}

/** What an entry says in some of its fields. */
export const textsIn = (
  { fields }: Collection,
  stored: Stored,
  names: readonly string[],
): readonly FieldText[] =>
  names.flatMap((name) => {
    const found = fields.get(name);
    if (!found) return [];
    const lines = linesIn(found.field, stored[found.key] ?? null);
    return [{ field: name, lines: lines.filter(({ text }) => text.trim()) }];
  });
