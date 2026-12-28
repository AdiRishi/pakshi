import type { Answer } from "../api.ts";

export type Menus = Answer<"menus.list">;
export type Menu = Menus["menus"][number];
export type Entry = Menu["entries"][number];
export type Link = Entry["items"][number];
export type MenuPage = Menus["pages"][number];
export type Pages = ReadonlyMap<string, MenuPage>;

type Entries = readonly Entry[];

/** What stands there in the first of these languages that has something, or else in any. */
export const textOf = (texts: Link["label"], ...languages: readonly string[]) =>
  languages.map((language) => texts?.[language]).find((text) => text !== undefined) ??
  Object.values(texts ?? {})[0];

const asEntry = (link: Link): Entry => ({ ...link, items: [] });
const asLink = ({ id, label, to }: Link): Link => ({ id, label, to });

/** With another version of this one, wherever it stands. `null` takes it out. */
export function withEntry(entries: Entries, id: string, next: Link | null): Entries {
  return entries.flatMap((entry) => {
    if (entry.id === id) return next ? [{ ...entry, ...asLink(next) }] : [];
    const items = entry.items.flatMap((item) => {
      if (item.id !== id) return [item];
      return next ? [asLink(next)] : [];
    });
    return [{ ...entry, items }];
  });
}

/** With a new one at the end, or at the end of what is below another one. */
export const withNew = (entries: Entries, link: Link, below: string | undefined): Entries =>
  below === undefined
    ? [...entries, asEntry(link)]
    : entries.map((entry) =>
        entry.id === below ? { ...entry, items: [...entry.items, link] } : entry,
      );

/** The one that this can go below: the one before it, unless it has something below itself. */
export function parentFor(entries: Entries, { id }: Link) {
  const at = entries.findIndex((entry) => entry.id === id);
  const entry = entries[at];
  return entry?.to && !entry.items.length ? entries[at - 1] : undefined;
}

export const movedBelow = (entries: Entries, link: Link, parent: Entry) =>
  withNew(withEntry(entries, link.id, null), asLink(link), parent.id);

/** Right behind the one that it was below. */
export const movedOut = (entries: Entries, link: Link): Entries =>
  entries.flatMap((entry) =>
    entry.items.some(({ id }) => id === link.id)
      ? [{ ...entry, items: entry.items.filter(({ id }) => id !== link.id) }, asEntry(link)]
      : [entry],
  );
