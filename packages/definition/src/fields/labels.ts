import { isOfShop } from "../site/shop.ts";
import type { CollectionDefinition, SiteDefinition } from "../site/site.ts";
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

/** For comparing labels. Staff read "Notes" and "notes" as the same. */
const spoken = (name: string, definition: CollectionDefinition) =>
  labelOf(name, definition).normalize().trim().toLocaleLowerCase();

/**
 * Tells the collection of an extension apart from another one with the same label, as in "Notes
 * (Music)". Its author can't know what else a site has. The site itself chooses other labels for its
 * own.
 */
export function withOwnLabels(collections: SiteDefinition["collections"]) {
  const all = Object.entries(collections).map(([full, definition]) => ({
    full,
    definition,
    label: spoken(full, definition),
    ...ownerOf(full),
  }));
  return Object.fromEntries(
    all.map(({ full, definition, label, extension, name }) => {
      const same = all.filter((one) => one.label === label);
      if (same.length === 1 || extension === null || isOfShop(full)) return [full, definition];
      const isTwice = same.filter((one) => one.extension === extension).length > 1;
      const more = [labelOf(extension, {}), ...(isTwice ? [labelOf(name, {})] : [])];
      return [full, { ...definition, label: `${labelOf(full, definition)} (${more.join(", ")})` }];
    }),
  );
}

/** Two lists that staff couldn't tell apart, and that the site can give other labels. */
export function findSameLabel(collections: SiteDefinition["collections"]) {
  const isOwn = (name: string) => ownerOf(name).extension === null;
  const own = Object.entries(collections)
    .filter(([, { staff }]) => staff !== "hidden")
    // The site can't change those of the shop and of an extension, so they come first.
    .toSorted(([one], [other]) => Number(isOwn(one)) - Number(isOwn(other)));
  return own.flatMap(([name, definition], at) => {
    const before = own
      .slice(0, at)
      .find(([other, one]) => spoken(other, one) === spoken(name, definition));
    return before && isOwn(name)
      ? [{ name, before: before[0], label: labelOf(name, definition) }]
      : [];
  });
}
