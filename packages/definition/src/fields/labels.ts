import type { FieldDefinition } from "./fields.ts";

/** "openHours" becomes "Open hours", and "classId" becomes "Class". */
function readable(name: string) {
  const words = name
    .replace(/(?<=[a-z\d])Ids?$/u, "")
    .replaceAll("_", " ")
    .replaceAll(/(?<=[a-z\d])(?=[A-Z])/gu, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What staff call one kind of block, in a page of sections or in a formatted text. */
export const blockLabelOf = (
  { labels = {} }: { readonly labels?: { readonly [block: string]: string } },
  block: string,
) => labels[block] ?? readable(block);

/** What people call a field or a collection: its `label`, or else its name in words. */
export const labelOf = (
  name: string,
  { label }: Pick<FieldDefinition, "label"> | { readonly label?: string },
) => label ?? readable(name.split("/").at(-1) ?? name);
