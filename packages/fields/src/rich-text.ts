import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { RichText, RichTextNode, Value } from "./types.ts";

const absolute = Schema.decodeUnknownOption(Schema.URLFromString);
const href = Schema.NonEmptyString.check(
  Schema.makeFilter((url) => {
    if (/[\s\\\p{Cc}]/u.test(url) || url.startsWith("//")) return false;
    const parsed = absolute(url);
    if (Option.isNone(parsed)) return !/^[^/?#]*:/u.test(url);
    return ["http:", "https:", "mailto:", "tel:"].includes(parsed.value.protocol);
  }),
);

const mark = Schema.Union([
  Schema.Struct({ type: Schema.Literals(["bold", "italic"]) }),
  Schema.Struct({ type: Schema.Literal("link"), attrs: Schema.Struct({ href }) }),
]);
const marks = Schema.optionalKey(
  Schema.Array(mark).check(
    Schema.makeFilter((items) => new Set(items.map((item) => item.type)).size === items.length),
  ),
);
const inline = Schema.optionalKey(
  Schema.Array(
    Schema.Union([
      Schema.Struct({ type: Schema.Literal("text"), text: Schema.NonEmptyString, marks }),
      Schema.Struct({ type: Schema.Literal("hardBreak"), marks }),
    ]),
  ),
);
const paragraph = Schema.Struct({ type: Schema.Literal("paragraph"), content: inline });

const block = Schema.suspend((): Schema.Codec<RichTextNode> => blockNode);
const list = Schema.NonEmptyArray(
  Schema.Struct({
    type: Schema.Literal("listItem"),
    content: Schema.TupleWithRest(Schema.Tuple([paragraph]), [block]),
  }),
);
const blockNode = Schema.Union([
  paragraph,
  Schema.Struct({
    type: Schema.Literal("heading"),
    attrs: Schema.Struct({ level: Schema.Literals([2, 3]) }),
    content: inline,
  }),
  Schema.Struct({ type: Schema.Literal("blockquote"), content: Schema.NonEmptyArray(block) }),
  Schema.Struct({ type: Schema.Literal("bulletList"), content: list }),
  Schema.Struct({
    type: Schema.Literal("orderedList"),
    attrs: Schema.optionalKey(
      Schema.Struct({
        start: Schema.Int.check(Schema.isGreaterThan(0)),
        type: Schema.optionalKey(Schema.Null),
      }),
    ),
    content: list,
  }),
  Schema.Struct({ type: Schema.Literal("horizontalRule") }),
]);

const document = Schema.Struct({
  type: Schema.Literal("doc"),
  content: Schema.NonEmptyArray(block),
}) satisfies Schema.Codec<RichText>;
const decode = Schema.decodeUnknownOption(document, { onExcessProperty: "error" });
/** Reads the value of a `richText` field that has been checked before. */
export const richTextIn = Schema.decodeUnknownSync(document);

function hasText(node: RichTextNode): boolean {
  if (node.type === "text") return node.text.trim() !== "";
  return "content" in node && (node.content?.some(hasText) ?? false);
}

export function richTextProblem(value: Value, required: boolean) {
  const result = decode(value);
  if (Option.isNone(result)) return "invalid";
  if (required && !result.value.content.some(hasText)) return "required";
}
