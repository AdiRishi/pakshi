import type { StudioMenuEntry, StudioMenuItem, StudioPage } from "@repo/definition";

/** What a menu entry says about where it leads, as far as a site can name it. */
interface Named {
  /** A page of Studio's own. */
  readonly page?: StudioPage;
  readonly link: { readonly params?: Readonly<Record<string, string>> };
}

function isIt({ page, link: { params = {} } }: Named, wanted: StudioMenuItem) {
  if (typeof wanted === "string") return page === wanted;
  if ("page" in wanted) return params["page"] === wanted.page;
  return "report" in wanted
    ? params["report"] === wanted.report
    : page === undefined && params["collection"] === wanted.collection;
}

export function findPage<Item extends Named>(
  items: readonly Item[],
  wanted: StudioMenuItem | null,
) {
  return wanted === null ? undefined : items.find((item) => isIt(item, wanted));
}

/**
 * The entries in the order of the site, some of them in a group. Whatever isn't there for this
 * person leaves no gap, and neither does a group with nothing in it.
 */
export const arrange = <Item extends Named>(
  items: readonly Item[],
  menu: readonly StudioMenuEntry[],
): readonly { readonly group: string | null; readonly items: readonly Item[] }[] =>
  menu
    .map((entry) => {
      const isGroup = typeof entry !== "string" && "group" in entry;
      const wanted = isGroup ? entry.items : [entry];
      return {
        group: isGroup ? entry.group : null,
        items: wanted.flatMap((one) => items.filter((item) => isIt(item, one))),
      };
    })
    .filter((entry) => entry.items.length > 0);
