import { labelOf } from "../fields/labels.ts";
import type { SiteDefinition, StudioMenuItem } from "../site/site.ts";
import { findTwice } from "./find.ts";

type Checked = Pick<
  SiteDefinition,
  "studio" | "collections" | "accounts" | "payments" | "shop" | "menus"
> &
  Partial<Pick<SiteDefinition, "handlers">>;

/** What a page of Studio needs that not every site has. */
const needs = {
  people: "accounts",
  payments: "payments",
  menus: "menus",
  orders: "shop",
  products: "shop",
  categories: "shop",
  stock: "shop",
  codes: "shop",
} as const satisfies { readonly [page: string]: keyof Checked };
const needsOf = (page: string) => Object.entries(needs).find(([one]) => one === page)?.[1];

/** The menu that a site writes for Studio, and its own names for the pages there. */
export function checkStudio(site: Checked) {
  const { names = {}, menu = [] } = site.studio ?? {};
  const { collections, handlers } = site;
  const missing = (place: string, page: string) => {
    const part = needsOf(page);
    return part !== undefined && !site[part]
      ? [`${place} has "${page}", and this site has no ${part}. Leave it out.`]
      : [];
  };
  const checkItem = (item: StudioMenuItem) => {
    const place = "studio.menu";
    if (typeof item === "string") return missing(place, item);
    if ("report" in item)
      return handlers && !handlers.reports.some(({ name }) => name === item.report)
        ? [
            `${place} has the report "${item.report}", and the files in src/handlers make no such report.`,
          ]
        : [];
    const collection = Object.hasOwn(collections, item.collection)
      ? collections[item.collection]
      : undefined;
    if (!collection)
      return [
        `${place} has the collection "${item.collection}". The site has ${Object.keys(collections).join(", ")}.`,
      ];
    return collection.staff === "hidden"
      ? [
          `${place} has ${item.collection}, which is hidden from staff. Leave it out, or remove staff: "hidden".`,
        ]
      : [];
  };
  const items = menu.flatMap((entry) =>
    typeof entry !== "string" && "group" in entry ? entry.items : [entry],
  );
  const twice = findTwice(
    items.map((item) =>
      typeof item === "string"
        ? item
        : "report" in item
          ? `the report ${item.report}`
          : `the collection ${labelOf(item.collection, {})}`,
    ),
  );
  return [
    ...Object.keys(names).flatMap((page) => missing("studio.names", page)),
    ...items.flatMap(checkItem),
    ...menu.flatMap((entry) =>
      typeof entry !== "string" && "group" in entry && !entry.items.length
        ? [`The group "${entry.group}" of studio.menu has nothing in it. Add items, or remove it.`]
        : [],
    ),
    ...(twice === undefined ? [] : [`studio.menu has ${twice} twice. Remove one of them.`]),
  ];
}
