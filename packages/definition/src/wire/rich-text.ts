import type { Json } from "./wire.ts";

type Node = { readonly [name: string]: Json };

const isNode = (value: Json): value is Node => value instanceof Object && !Array.isArray(value);
const isString = (value: Json | undefined): value is string => Object(value) instanceof String;
const isInLine = (value: Json) =>
  isNode(value) && (value.type === "text" || value.type === "hardBreak");

/**
 * The words of a formatted text without their formatting, with a line for each paragraph
 * and each row of a table. The site's
 * own blocks have none, unless `wordsOf` finds some.
 */
export function wordsIn(node: Json, wordsOf: (block: Node) => string = () => ""): string {
  if (!isNode(node)) return "";
  if (node.type === "block") return wordsOf(node);
  if (node.type === "hardBreak") return "\n";
  if (node.type === "text") return isString(node.text) ? node.text : "";
  const parts: readonly Json[] = Array.isArray(node.content) ? node.content : [];
  if (node.type === "tableRow")
    return parts.map((cell) => wordsIn(cell, wordsOf).replaceAll("\n", " ")).join(" | ");
  return parts
    .map((part, index) => `${index > 0 && !isInLine(part) ? "\n" : ""}${wordsIn(part, wordsOf)}`)
    .join("");
}
