import type {
  MenuEntryDefinition,
  MenuLabel,
  MenuLinkDefinition,
  SiteDefinition,
} from "../site/site.ts";
import { readPlace } from "../values/places.ts";
import { isName } from "./names.ts";
import { namesIn } from "./path.ts";

/** What staff find in a menu before they change it has to work in every language. */
export function checkMenus({
  menus = {},
  collections,
  languages,
}: Pick<SiteDefinition, "menus" | "collections" | "languages">) {
  const checkLabel = (place: string, label: MenuLabel | undefined) => {
    if (label === undefined || typeof label === "string") return [];
    const missing = languages.filter((language) => !label[language]);
    const unknown = Object.keys(label).filter((language) => !languages.includes(language));
    return [
      ...(missing.length
        ? [`The label of ${place} has no text for ${missing.join(" and ")}. Add it.`]
        : []),
      ...(unknown.length
        ? [
            `The label of ${place} has a text for ${unknown.join(" and ")}, which isn't in languages. The site has ${languages.join(", ")}.`,
          ]
        : []),
    ];
  };
  const checkTarget = (place: string, entry: MenuEntryDefinition | MenuLinkDefinition) => {
    const page = "page" in entry ? entry.page : undefined;
    const path = "path" in entry ? entry.path : undefined;
    const collection = page === undefined ? undefined : collections[page];
    const isPage = collection?.made === "single" && collection.path !== undefined;
    return [
      ...(page !== undefined && !isPage
        ? [`${place} leads to "${page}", which is no page. Name a single() that has a path.`]
        : []),
      ...(path !== undefined && readPlace(path) === null
        ? [`The path of ${place} is "${path}", which isn't an address of the site. Write "/news".`]
        : []),
      ...(path !== undefined && namesIn(path).some((name) => name !== "language")
        ? [`The path of ${place} is "${path}". Only $language can be in it.`]
        : []),
    ];
  };
  return Object.entries(menus).flatMap(([name, { default: entries = [] }]) => [
    ...(isName(name)
      ? []
      : [`"${name}" can't be the name of a menu. Use letters and numbers, as in main.`]),
    ...entries.flatMap((entry, at) => {
      const place = `menus.${name}.default[${at}]`;
      return [
        ...checkLabel(place, entry.label),
        ...checkTarget(place, entry),
        ...(entry.items ?? []).flatMap((item, inside) => [
          ...checkLabel(`${place}.items[${inside}]`, item.label),
          ...checkTarget(`${place}.items[${inside}]`, item),
          ...("items" in item && item.items !== undefined
            ? [
                `${place}.items[${inside}] has items of its own, and a menu has two levels. Move them up.`,
              ]
            : []),
        ]),
      ];
    }),
  ]);
}

/**
 * Paths of a menu that are the same in every language, on a site whose other pages have the language
 * in their address. That can be right, so it is only worth a sentence.
 */
export function menusWithoutLanguage({
  menus = {},
  collections,
  languages,
}: Pick<SiteDefinition, "menus" | "collections" | "languages">) {
  const hasLanguage = Object.values(collections).some(({ path }) => path?.includes("$language"));
  if (languages.length < 2 || !hasLanguage) return [];
  return Object.entries(menus).flatMap(([name, { default: entries = [] }]) =>
    entries
      .flatMap((entry) => [entry, ...(entry.items ?? [])])
      .flatMap((entry) =>
        "path" in entry && !entry.path.includes("$language")
          ? [
              `The menu ${name} leads to ${entry.path} in every language. If that page has the language in its address, write "/$language${entry.path === "/" ? "" : entry.path}".`,
            ]
          : [],
      ),
  );
}
