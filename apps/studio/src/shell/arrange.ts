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

/** A role can start on a page that is missing from its menu but available through Find. */
export function firstPage<Item extends Named>(
  items: readonly Item[],
  opensOn: StudioMenuItem | null,
) {
  return opensOn === null ? undefined : items.find((item) => isIt(item, opensOn));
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
