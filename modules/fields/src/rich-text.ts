import type { FieldDefinition, Fields, Json } from "@repo/definition";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { textOf } from "./scalars.ts";
import type { Values } from "./values.ts";

const readNode = Schema.decodeUnknownOption(
  Schema.Struct({
    type: Schema.optionalKey(Schema.String),
    text: Schema.optionalKey(Schema.String),
    content: Schema.optionalKey(Schema.Array(Schema.Json)),
  }),
);
const readBlock = Schema.decodeUnknownOption(
  Schema.Struct({
    type: Schema.Literal("block"),
    attrs: Schema.Struct({ block: Schema.String, values: Schema.JsonObject }),
  }),
);
interface Block {
  readonly block: string;
  readonly values: Values;
}
const readItems = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const readText = Schema.decodeUnknownOption(
  Schema.Struct({ $text: Schema.Struct({ document: Schema.Json }) }),
);
const inOneLine = new Set(["text", "hardBreak"]);

/**
 * The words of a document without their formatting, with a line for each paragraph. The site's own
 * blocks have none, unless `wordsOf` finds some.
 */
export function plainText(document: Json, wordsOf: (block: Block) => string = () => ""): string {
  const node = Option.getOrUndefined(readNode(document));
  if (!node) return "";
  const block = Option.getOrUndefined(readBlock(document));
  if (block) return wordsOf(block.attrs);
  if (node.type === "hardBreak") return "\n";
  if (node.text !== undefined) return node.text;
  const parts = node.content ?? [];
  return parts
    .map((part, index) => {
      const type = Option.getOrUndefined(readNode(part))?.type ?? "";
      return `${index > 0 && !inOneLine.has(type) ? "\n" : ""}${plainText(part, wordsOf)}`;
    })
    .join("");
}

/** The same with everything that the site's own blocks say, for a search. */
export const allText = (
  { blocks = {} }: Extract<FieldDefinition, { kind: "richText" }>,
  document: Json,
): string => plainText(document, ({ block, values }) => wordsIn(blocks[block] ?? {}, values));

/** What values say in the form in which they cross the wire, and in which a block keeps them. */
const wordsIn = (fields: Fields, values: Values): string =>
  Object.entries(fields)
    .map(([name, field]) => wordsOfValue(field, values[name] ?? null))
    .filter(Boolean)
    .join("\n");

function wordsOfValue(field: FieldDefinition, value: Json): string {
  switch (field.kind) {
    case "text":
      return textOf(value);
    case "richText":
      return allText(field, Option.getOrUndefined(readText(value))?.$text.document ?? null);
    case "list":
    case "blocks":
      return Option.getOrElse(readItems(value), () => [])
        .map((item) =>
          wordsIn(
            field.kind === "list" ? field.fields : (field.types[textOf(item.type)] ?? {}),
            item,
          ),
        )
        .join("\n");
    default:
      return "";
  }
}
