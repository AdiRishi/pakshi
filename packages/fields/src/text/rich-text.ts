import { wordsIn, type Json } from "@repo/definition/wire";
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

type Node = { readonly [name: string]: Json };
const isNode = (value: Json | undefined): value is Node =>
  value instanceof Object && !Array.isArray(value);
const listIn = (value: Json | undefined): readonly Json[] | undefined =>
  Array.isArray(value) ? value : undefined;

const decodePart = Schema.decodeUnknownOption(Part);
/** It asks for the type first. A schema would go through all that is inside, again at each level. */
const readPart = (node: Json) =>
  isNode(node) && (node.type === "image" || node.type === "block")
    ? Option.getOrUndefined(decodePart(node))
    : undefined;
const contentOf = (node: Json) => (isNode(node) ? listIn(node.content) : undefined);
const marksOf = (node: Json) => (isNode(node) ? listIn(node.marks)?.filter(isNode) : undefined);

/** The parts of a document in the order in which people read them. */
export function partsIn(document: Json): readonly Part[] {
  const part = readPart(document);
  return part ? [part] : (contentOf(document) ?? []).flatMap(partsIn);
}

const readAddress = Schema.decodeUnknownOption(Schema.Struct({ href: Schema.String }));

/**
 * Where the links of a document lead, with an empty address for one that leads nowhere. Those in the
 * site's own blocks belong to the fields there.
 */
export function linksIn(document: Json): readonly string[] {
  if (readPart(document)) return [];
  return [
    ...(marksOf(document) ?? [])
      .filter(({ type }) => type === "link")
      .map(({ attrs }) => Option.getOrUndefined(readAddress(attrs))?.href ?? ""),
    ...(contentOf(document) ?? []).flatMap(linksIn),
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
  const changeMark = (mark: Node) => {
    const link = mark.type === "link" ? Option.getOrUndefined(readAddress(mark.attrs)) : undefined;
    if (!link) return [mark];
    const href = change(link.href);
    return href === undefined
      ? []
      : [{ ...mark, attrs: { ...(isNode(mark.attrs) && mark.attrs), href } }];
  };
  const visit = (node: Json): Json => {
    if (!isNode(node) || readPart(node)) return node;
    const [marks, content] = [marksOf(node), contentOf(node)];
    return {
      ...node,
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
    const part = readPart(node);
    if (part) {
      const attrs = change(part, count++);
      return attrs === undefined ? [] : [{ type: part.type, attrs }];
    }
    const content = contentOf(node);
    return [isNode(node) && content ? { ...node, content: content.flatMap(visit) } : node];
  };
  return visit(document)[0] ?? null;
}

/**
 * The words of a document without their formatting. `wordsOf` finds those in the site's own blocks.
 */
export const plainText = (document: Json, wordsOf: (block: Block) => string) =>
  wordsIn(document, (node) => {
    const part = readPart(node);
    return part?.type === "block" ? wordsOf(part.attrs) : "";
  });
