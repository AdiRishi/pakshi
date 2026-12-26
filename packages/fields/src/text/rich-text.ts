import type { Json } from "@repo/definition/wire";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * What stands between the paragraphs of a document: a picture, or one of the site's own blocks. A
 * block has values of the wire until `encode` stores it, and then they are kept like those of a list.
 */
const Part = Schema.Union([
  Schema.Struct({ type: Schema.Literal("image"), attrs: Schema.Struct({ image: Schema.Json }) }),
  Schema.Struct({
    type: Schema.Literal("block"),
    attrs: Schema.Struct({ id: Schema.String, block: Schema.String, values: Schema.JsonObject }),
  }),
]);
export type Part = typeof Part.Type;
export type Block = Extract<Part, { readonly type: "block" }>["attrs"];

const readPart = Schema.decodeUnknownOption(Part);
const readHolder = Schema.decodeUnknownOption(
  Schema.StructWithRest(Schema.Struct({ content: Schema.Array(Schema.Json) }), [
    Schema.Record(Schema.String, Schema.Json),
  ]),
);
const readNode = Schema.decodeUnknownOption(
  Schema.Struct({
    type: Schema.optionalKey(Schema.String),
    text: Schema.optionalKey(Schema.String),
    content: Schema.optionalKey(Schema.Array(Schema.Json)),
  }),
);
const inOneLine = new Set(["text", "hardBreak"]);

/** The parts of a document in the order in which people read them. */
export function partsIn(document: Json): readonly Part[] {
  const part = Option.getOrUndefined(readPart(document));
  if (part) return [part];
  return (Option.getOrUndefined(readHolder(document))?.content ?? []).flatMap(partsIn);
}

const readMarks = Schema.decodeUnknownOption(
  Schema.Struct({ marks: Schema.Array(Schema.JsonObject) }),
);
const readObject = Schema.decodeUnknownOption(Schema.JsonObject);
const readAttributes = (attrs: Json | undefined) => Option.getOrElse(readObject(attrs), () => ({}));
const readAddress = Schema.decodeUnknownOption(Schema.Struct({ href: Schema.String }));

/**
 * Where the links of a document lead, with an empty address for one that leads nowhere. Those in the
 * site's own blocks belong to the fields there.
 */
export function linksIn(document: Json): readonly string[] {
  if (Option.isSome(readPart(document))) return [];
  const marks = Option.getOrUndefined(readMarks(document))?.marks ?? [];
  return [
    ...marks
      .filter(({ type }) => type === "link")
      .map(({ attrs }) => Option.getOrUndefined(readAddress(attrs))?.href ?? ""),
    ...(Option.getOrUndefined(readHolder(document))?.content ?? []).flatMap(linksIn),
  ];
}

/** How a text keeps a link to a stored file. Its ending, such as `#page=4`, stays. */
export const linkTo = (id: string, link: string) =>
  `pakshi-file:${id}${/[?#].*$/su.exec(link)?.[0] ?? ""}`;
/** The file that a kept link opens, with its ending, or `undefined` for any other link. */
export function linkedFile(link: string) {
  const [, id, ending = ""] = /^pakshi-file:([^?#]+)(.*)$/su.exec(link) ?? [];
  return id === undefined ? undefined : { id, ending };
}

/** The files that the links of a kept document open. */
export const linkedFiles = (document: Json): readonly string[] =>
  linksIn(document).flatMap((link) => linkedFile(link)?.id ?? []);

/**
 * The same document with other addresses for its links. One that gets none is no link any more, and
 * its words stay.
 */
export function changeLinks(document: Json, change: (link: string) => string | undefined): Json {
  const changeMark = (mark: { readonly [name: string]: Json }) => {
    const link = mark.type === "link" ? Option.getOrUndefined(readAddress(mark.attrs)) : undefined;
    if (!link) return [mark];
    const href = change(link.href);
    return href === undefined ? [] : [{ ...mark, attrs: { ...readAttributes(mark.attrs), href } }];
  };
  const visit = (node: Json): Json => {
    if (Option.isSome(readPart(node))) return node;
    const whole = Option.getOrUndefined(readObject(node));
    if (!whole) return node;
    const marks = Option.getOrUndefined(readMarks(node))?.marks;
    const content = Option.getOrUndefined(readHolder(node))?.content;
    return {
      ...whole,
      ...(marks && { marks: marks.flatMap(changeMark) }),
      ...(content && { content: content.map(visit) }),
    };
  };
  return visit(document);
}

/**
 * The same document with other attributes for its parts, which it asks for in their order. A part
 * that gets none is left out.
 */
export function changeParts(
  document: Json,
  change: (part: Part, index: number) => Json | undefined,
): Json {
  let count = 0;
  const visit = (node: Json): readonly Json[] => {
    const part = Option.getOrUndefined(readPart(node));
    if (part) {
      const attrs = change(part, count++);
      return attrs === undefined ? [] : [{ type: part.type, attrs }];
    }
    const holder = Option.getOrUndefined(readHolder(node));
    return [holder ? { ...holder, content: holder.content.flatMap(visit) } : node];
  };
  return visit(document)[0] ?? null;
}

/**
 * The words of a document without their formatting, with a line for each paragraph. The site's own
 * blocks have none, unless `wordsOf` finds some.
 */
export function plainText(document: Json, wordsOf: (block: Block) => string = () => ""): string {
  const part = Option.getOrUndefined(readPart(document));
  if (part) return part.type === "block" ? wordsOf(part.attrs) : "";
  const node = Option.getOrUndefined(readNode(document));
  if (!node) return "";
  if (node.type === "hardBreak") return "\n";
  if (node.text !== undefined) return node.text;
  const parts = node.content ?? [];
  return parts
    .map((inner, index) => {
      const type = Option.getOrUndefined(readNode(inner))?.type ?? "";
      return `${index > 0 && !inOneLine.has(type) ? "\n" : ""}${plainText(inner, wordsOf)}`;
    })
    .join("");
}
