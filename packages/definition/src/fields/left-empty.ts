import type { Json } from "../wire/wire.ts";
import type { FieldDefinition } from "./fields.ts";

const isObject = (value: Json | undefined): value is { readonly [name: string]: Json } =>
  value instanceof Object && !Array.isArray(value);
const isBlankText = (value: Json) => typeof value === "string" && !value.trim();
const parts = new Set<Json | undefined>(["image", "block", "horizontalRule"]);

/** Staff clear the field by removing the last choice. Site code can still write an explicit []. */
export const selectedValues = (
  field: Extract<FieldDefinition, { kind: "select" | "reference" }>,
  values: readonly string[],
) => (field.optional && values.length === 0 ? null : values);

/** Whether a formatted text has something beside its words, such as a picture. */
export const hasParts = (document: Json) =>
  isObject(document) &&
  Array.isArray(document["content"]) &&
  document["content"].some((node: Json) => isObject(node) && parts.has(node["type"]));

/**
 * Whether somebody who filled in a form or a page in Studio left this empty. A box that isn't ticked
 * is, and so are a list without items, a group of only such values, and an address with only its
 * country, which a form can have chosen already. An optional value is then `null`.
 */
export function isLeftEmpty(field: FieldDefinition, value: Json | undefined): boolean {
  if (value === undefined || value === null || value === false) return true;
  if (isBlankText(value)) return true;
  if (Array.isArray(value)) return !value.length;
  if (!isObject(value)) return false;
  switch (field.kind) {
    case "group":
      return Object.entries(field.fields).every(([name, one]) => isLeftEmpty(one, value[name]));
    case "address":
      return Object.entries(value).every(
        ([part, text]) => part === "country" || part === "lines" || isBlankText(text),
      );
    case "richText": {
      const text = value["$text"];
      return (
        isObject(text) && isBlankText(text["plain"] ?? "") && !hasParts(text["document"] ?? null)
      );
    }
    default:
      return false;
  }
}
