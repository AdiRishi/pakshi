import type { Json } from "@repo/definition";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const readNode = Schema.decodeUnknownOption(
  Schema.Struct({
    type: Schema.optionalKey(Schema.String),
    text: Schema.optionalKey(Schema.String),
    content: Schema.optionalKey(Schema.Array(Schema.Json)),
  }),
);
const inOneLine = new Set(["text", "hardBreak"]);

/** The words of a document without their formatting, with a line for each paragraph. */
export function plainText(document: Json): string {
  const node = Option.getOrUndefined(readNode(document));
  if (!node) return "";
  if (node.type === "hardBreak") return "\n";
  if (node.text !== undefined) return node.text;
  const parts = node.content ?? [];
  return parts
    .map((part, index) => {
      const type = Option.getOrUndefined(readNode(part))?.type ?? "";
      return `${index > 0 && !inOneLine.has(type) ? "\n" : ""}${plainText(part)}`;
    })
    .join("");
}
