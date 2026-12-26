import { isOfShop } from "../site/shop.ts";
import type { CollectionDefinition } from "../site/site.ts";
import { ownerOf } from "../wire/wire.ts";
import type { FieldDefinition } from "./fields.ts";

/** "openHours" becomes "Open hours", and "classId" becomes "Class". */
function readable(name: string) {
  const words = name
    .replace(/(?<=[a-z\d])Ids?$/u, "")
    .replaceAll(/[_-]/gu, " ")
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

/**
 * Gives every collection a label of its own, as in "Notes" and "Notes (Music)". Two authors can choose
 * the same one, and nobody could tell their lists apart in Studio.
 */
export function withOwnLabels(collections: { readonly [name: string]: CollectionDefinition }): {
  readonly [name: string]: CollectionDefinition;
} {
  const all = Object.entries(collections).map(([full, definition]) => ({
    full,
    definition,
    label: labelOf(full, definition),
    ...ownerOf(full),
  }));
  return Object.fromEntries(
    all.map(({ full, definition, label, extension, name }) => {
      const same = all.filter((one) => one.label === label);
      // What every shop has keeps its name, in the language of whoever reads it.
      if (same.length === 1 || isOfShop(full)) return [full, definition];
      const nextToIt = same.filter((one) => one.extension === extension || isOfShop(one.full));
      const more = [
        ...(extension === null ? [] : [labelOf(extension, {})]),
        ...(nextToIt.length > 1 ? [labelOf(name, {})] : []),
      ];
      return [
        full,
        more.length ? { ...definition, label: `${label} (${more.join(", ")})` } : definition,
      ];
    }),
  );
}
