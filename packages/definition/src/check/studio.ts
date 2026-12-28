import { starterRoles } from "../site/permissions.ts";
import { isOfShop } from "../site/shop.ts";
import type { SiteDefinition, StudioMenuEntry, StudioMenuItem } from "../site/site.ts";
import { missingFor, studioPages, type StudioPage } from "../site/studio-pages.ts";
import { findTwice } from "./find.ts";

type Checked = Pick<
  SiteDefinition,
  "studio" | "roles" | "languages" | "collections" | "accounts" | "payments" | "shop" | "menus"
> &
  Partial<Pick<SiteDefinition, "handlers">>;

/** What an entry of the menu is, as whoever wrote it finds it there. */
function said(item: StudioMenuItem) {
  if (typeof item === "string") return `"${item}"`;
  if ("page" in item) return `the page "${item.page}"`;
  return "report" in item ? `the report "${item.report}"` : `the collection "${item.collection}"`;
}

/** The menu that a site writes for Studio, and its own names for the pages there. */
export function checkStudio(site: Checked) {
  const { names = {}, menu, replace = [], byRole = {} } = site.studio ?? {};
  const { collections, handlers } = site;
  const seen = {
    ...site,
    collections: Object.values(collections).filter(({ staff }) => staff !== "hidden"),
  };
  const missing = (place: string, page: StudioPage) => {
    const part = missingFor(page, seen);
    return part === undefined
      ? []
      : [`${place} has "${page}", and this site has no ${part}. Leave it out.`];
  };
  const checkItem = (place: string, item: StudioMenuItem) => {
    if (typeof item === "string") return missing(place, item);
    if ("page" in item)
      return handlers && !handlers.pages?.some(({ name }) => name === item.page)
        ? [
            `${place} has ${said(item)}, but neither src/studio nor an installed module provides it.`,
          ]
        : [];
    if ("report" in item)
      return handlers && !handlers.reports.some(({ name }) => name === item.report)
        ? [`${place} has ${said(item)}, and the files in src/handlers make no such report.`]
        : [];
    if (isOfShop(item.collection))
      return [`${place} has ${said(item)}. Write "products" or "categories" instead.`];
    const collection = Object.hasOwn(collections, item.collection)
      ? collections[item.collection]
      : undefined;
    if (!collection)
      return [`${place} has ${said(item)}. The site has ${Object.keys(collections).join(", ")}.`];
    return collection.staff === "hidden"
      ? [
          `${place} has ${item.collection}, which is hidden from staff. Leave it out, or remove staff: "hidden".`,
        ]
      : [];
  };
  const checkMenu = (place: string, entries: readonly StudioMenuEntry[] = []) => {
    const items = entries.flatMap((entry) =>
      typeof entry !== "string" && "group" in entry ? entry.items : [entry],
    );
    const twice = findTwice(items.map(said));
    return [
      ...items.flatMap((item) => checkItem(place, item)),
      ...entries.flatMap((entry) =>
        typeof entry !== "string" && "group" in entry && !entry.items.length
          ? [`The group "${entry.group}" of ${place} has nothing in it. Add items, or remove it.`]
          : [],
      ),
      ...(twice === undefined ? [] : [`${place} has ${twice} twice. Remove one of them.`]),
    ];
  };
  const roles = new Set(["owner", ...starterRoles, ...Object.keys(site.roles ?? {})]);
  const named = studioPages.filter((page) => names[page] !== undefined);
  const sameName = findTwice(Object.values(names));
  const repeated = findTwice(replace.map(({ screen }) => said(screen)));
  return [
    ...named.flatMap((page) => missing("studio.names", page)),
    ...checkMenu("studio.menu", menu),
    ...replace.flatMap(({ screen, page }) => [
      ...checkItem("studio.replace", screen),
      ...checkItem("studio.replace", { page }),
      ...(typeof screen !== "string" && collections[screen.collection]?.made === "single"
        ? [`studio.replace has ${said(screen)}, which opens an editor. Choose a list instead.`]
        : []),
    ]),
    ...(repeated === undefined
      ? []
      : [`studio.replace has ${repeated} twice. Choose one page for it.`]),
    ...Object.entries(byRole).flatMap(([role, { opensOn, menu }]) => {
      const place = `studio.byRole.${role}`;
      return [
        ...(roles.has(role)
          ? []
          : [`${place} names an unknown role. Choose one of ${[...roles].join(", ")}.`]),
        ...(opensOn === undefined ? [] : checkItem(`${place}.opensOn`, opensOn)),
        ...checkMenu(`${place}.menu`, menu),
      ];
    }),
    ...(sameName === undefined
      ? []
      : [`studio.names has "${sameName}" for two pages. Give one of them another name.`]),
  ];
}
