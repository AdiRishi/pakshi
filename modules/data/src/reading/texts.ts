import type { FieldDefinition, Json } from "@repo/definition";

import { keyOf, type Collection } from "../schema/layout.ts";
import { insideOf, readItems, readText, readTranscript } from "../values/decode.ts";
import type { Stored } from "../values/encode.ts";
import { textOf } from "../values/scalars.ts";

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

/** What a value says in words. Private fields inside a list or a block stay out. */
function linesIn(field: FieldDefinition, value: Json): readonly Line[] {
  switch (field.kind) {
    case "text":
      return paragraphs(textOf(value));
    case "richText":
      return paragraphs(readText(value)?.[1] ?? "");
    case "transcript":
      return readTranscript(value)?.[1] ?? [];
    case "list":
    case "blocks":
      return (readItems(value) ?? []).flatMap((item) =>
        Object.entries(insideOf(field, item)).flatMap(([name, inside]) =>
          "private" in inside && inside.private
            ? []
            : linesIn(inside, item[keyOf(name, inside)] ?? null),
        ),
      );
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
