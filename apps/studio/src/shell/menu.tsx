import {
  categoriesCollection,
  opensPage,
  productsCollection,
  type StudioPage,
} from "@repo/definition";
import type { MenuPart, Place, PlaceGroup } from "@repo/ui";
import {
  Link,
  trimPathRight,
  useMatches,
  useRouter,
  type AnyRoute,
  type LinkProps,
} from "@tanstack/react-router";
import {
  ChartNoAxesColumn,
  FileText,
  Folder,
  Package,
  Table2,
  type LucideIcon,
} from "lucide-react";
import { useMemo } from "react";

import { useWords } from "../i18n/words.ts";
import { arrange, findPage } from "./arrange.ts";
import { useCan, useMe } from "./me.ts";
import { useSite, type Collection, type Site } from "./site.ts";
import { useWaiting, type Waits } from "./waiting.ts";
import { words } from "./words.ts";

/** Where the work comes in. */
const dailyParts = ["own", "orders", "stock", "records"] as const;
/** What staff look after, with less of a hurry. */
const managedParts = ["products", "people", "website", "emails", "payments", "reports"] as const;
/** What the menu consists of, in its order. */
const parts = ["home", ...dailyParts, ...managedParts, "settings"] as const;

export interface MenuItem {
  readonly part: (typeof parts)[number];
  readonly label: string;
  /**
   * A route of the feature, with its params. The router's own type for it would need every route,
   * and each route has this menu in it.
   */
  readonly link: {
    readonly to: string;
    readonly params?: Readonly<Record<string, string>>;
    readonly search?: object;
  };
  readonly icon: LucideIcon;
  /** A page of Studio's own, by the name that a site has for it in its menu. */
  readonly page?: StudioPage;
  readonly replacement?: { readonly page: string; readonly label: string };
  /** Where something can wait for staff. The menu says how much does. */
  readonly waits?: Waits;
}

export interface PageContext {
  readonly canReadUsage: boolean;
  readonly site: Site;
  /** What this person may do. */
  readonly can: ReturnType<typeof useCan>;
  /** Whether one of the pages that a site can name is there for them. */
  readonly opens: (page: StudioPage) => boolean;
}

export interface MenuContext extends PageContext {
  readonly language: "en" | "fr";
  /** What the pages are called. */
  readonly names: (typeof words)["en"]["menu"];
}

/** Something that somebody can begin from anywhere, such as a new booking. */
export interface Beginning {
  /** Never the label, because a site can choose the same words for two lists. */
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** Asked at the moment that somebody begins, because a new entry gets an ID of its own. */
  readonly link: () => MenuItem["link"];
}

export interface BeginningContext extends PageContext {
  /** What it is called to begin each of them. */
  readonly names: (typeof words)["en"]["beginnings"];
  /** The same for a person, and for something in a list. */
  readonly newOne: ReturnType<typeof useNewOne>;
}

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** Whether this site has the page and this person's role includes it. Without it, both do. */
    isHere?: (context: PageContext) => boolean;
    /** What a feature adds to the menu, for this site and this person. */
    menu?: (context: MenuContext) => readonly MenuItem[];
    /** What this person can begin there, for the search. */
    beginnings?: (context: BeginningContext) => readonly Beginning[];
  }
}

/** Who opens Studio, and what the site has for them. */
export function usePageContext(): PageContext {
  const site = useSite();
  const can = useCan();
  const { canReadUsage } = useMe();
  return useMemo(() => contextFor(site, can, canReadUsage), [site, can, canReadUsage]);
}

/** What is there for somebody, if the site answers them with `site`. */
export const contextFor = (
  site: Site,
  can: PageContext["can"],
  canReadUsage = false,
): PageContext => ({
  canReadUsage,
  site,
  can,
  opens: (page) => opensPage(page, site, can),
});

/** Everything that this person can open, in the order of the parts. */
export function useMenuItems(): readonly MenuItem[] {
  return useItemsFor(usePageContext()).items;
}

export function useFirstPage() {
  return useItemsFor(usePageContext()).first;
}

/** What the pages are called: in the words of the business, or else in those of Studio. */
export function usePageNames(): MenuContext["names"] {
  const { menu } = useWords(words);
  const { names } = useSite();
  return useMemo(() => ({ ...menu, ...names }), [menu, names]);
}

/** Gives a function for what something new is called: the usual word, or one in those of the site. */
export function useNewOne() {
  const { person, product, category, newIn } = useWords(words).beginnings;
  const { names } = useSite();
  return (of: "people" | Pick<Collection, "name" | "label">) => {
    if (of === "people") return names["people"] === undefined ? person : newIn(names["people"]);
    if (of.name === productsCollection && names["products"] === undefined) return product;
    if (of.name === categoriesCollection && names["categories"] === undefined) return category;
    return newIn(of.label);
  };
}

function useItemsFor(context: PageContext) {
  const names = usePageNames();
  const language = useWords({ en: "en", fr: "fr" } as const);
  const { routesById } = useRouter();
  return useMemo(() => {
    const items = Object.values(routesById).flatMap(({ options: { staticData } }) =>
      staticData?.isHere?.(context) === false
        ? []
        : (staticData?.menu?.({ ...context, names, language }) ?? []),
    );
    const all = parts.flatMap((part) => items.filter((item) => item.part === part));
    const first = findPage(all, context.site.opensOn);

    // A site can still name the custom page explicitly in a role's menu or landing page.
    const destinations = new Map(all.map((item) => [item, item]));
    for (const { screen, page } of context.site.replace) {
      const original = findPage(all, screen);
      const custom = findPage(all, { page });
      if (!original || !custom) continue;
      destinations.set(original, { ...original, replacement: { page, label: custom.label } });
      destinations.delete(custom);
    }
    return { all, first, items: [...destinations.values()] };
  }, [routesById, context, names, language]);
}

/** Everything that this person can begin. */
export function useBeginnings(): readonly Beginning[] {
  const context = usePageContext();
  const { beginnings: names } = useWords(words);
  const newOne = useNewOne();
  const { routesById } = useRouter();
  return Object.values(routesById).flatMap(({ options: { staticData } }) =>
    staticData?.isHere?.(context) === false
      ? []
      : (staticData?.beginnings?.({ ...context, names, newOne }) ?? []),
  );
}

/** Gives a function that says whether a page of Studio is there for this person. */
export function useMayOpen() {
  const context = usePageContext();
  const { routesByPath } = useRouter();
  return (to: keyof typeof routesByPath) => {
    let route: AnyRoute | undefined = routesByPath[to];
    for (; route; route = route.parentRoute) {
      if (route.options.staticData?.isHere?.(context) === false) return false;
    }
    return true;
  };
}

/** Whether the page that is open is there for this person. The server refuses its data anyway. */
export function useIsHere() {
  const context = usePageContext();
  return useMatches({
    select: (matches) => matches.every(({ staticData }) => staticData.isHere?.(context) !== false),
  });
}

/** With more than this, the groups are closed and the rest has a title above it. */
const mostAtOnce = 8;
/** With more lists than this, those that nobody waits in stand together. */
const mostLists = 3;

// SAFETY: Each feature names one of its own routes.
export const linkTo = ({ link }: Pick<MenuItem, "link">) => link as LinkProps;
// SAFETY: The same.
export const linkToBegin = ({ link }: Beginning) => link() as LinkProps;

/** Home is open with any search, because a role with a first page of its own needs one to get there. */
const activeOptionsOf = ({ link: { to } }: MenuItem) =>
  to === "/" ? { exact: true, includeSearch: false } : { exact: false };

/** The menu in its parts. An owner opens the website in it, and an editor sees all of its pages. */
export const useMenu = () => useMenuFor(usePageContext());

/** The menu that somebody with other permissions gets. */
export function useMenuFor(context: PageContext) {
  const { items, all, first } = useItemsFor(context);
  const router = useRouter();
  const current = useMatches({ select: (matches) => matches.at(-1) });
  const pathname = trimPathRight(current?.pathname ?? "/");
  const pathTo = (item: MenuItem) => router.buildLocation(linkTo(item)).pathname;
  // Only options accepted by this route open its standard view. Role preview applies to both.
  const standard = Object.entries(current?._strictSearch ?? {}).some(
    ([key, value]) => key !== "as" && value !== undefined,
  );
  const replaced = standard
    ? undefined
    : items.find((item) => item.replacement && pathTo(item) === pathname);
  const { allProducts, daily, managed, lists, website, reports } = useWords(words);
  const names = usePageNames();

  const isHere = (item: MenuItem) => {
    const to = pathTo(item);
    return pathname === to || (item.link.to !== "/" && pathname.startsWith(`${to}/`));
  };
  const countOf = (inside: readonly MenuItem[]) => {
    const waits = inside.flatMap((item) => (item.waits ? [item.waits] : []));
    return waits.length ? () => useWaiting(waits) ?? 0 : undefined;
  };
  const placeOf = (item: MenuItem): Place => ({
    label: item.label,
    link: <Link {...linkTo(item)} activeOptions={activeOptionsOf(item)} />,
    icon: <item.icon aria-hidden />,
    isHere: isHere(item),
    useCount: countOf([item]),
  });

  const inOne = (
    inside: readonly MenuItem[],
    label: string,
    Icon: LucideIcon,
  ): readonly (Place | PlaceGroup)[] =>
    inside.length < 2
      ? inside.map(placeOf)
      : [
          {
            label,
            icon: <Icon aria-hidden />,
            useCount: countOf(inside),
            places: inside.map((item) => ({
              ...placeOf(item),
              // The first of them would have the name of the part again.
              label: item.page === "products" && item.label === label ? allProducts : item.label,
            })),
          },
        ];

  const inPart = (part: MenuItem["part"]) => items.filter((item) => item.part === part);
  const placesOf = (part: MenuItem["part"]) => {
    const inside = inPart(part);
    if (part === "products") return inOne(inside, names.products, Package);
    if (part === "website") return inOne(inside, website, FileText);
    if (part === "reports") return inOne(inside, reports, ChartNoAxesColumn);
    if (part === "records" && inside.length > mostLists) {
      const quiet = inside.filter(({ waits }) => !waits);
      return [...inside.filter(({ waits }) => waits).map(placeOf), ...inOne(quiet, lists, Table2)];
    }
    return inside.map(placeOf);
  };
  const home = inPart("home").map(placeOf);
  const settings = { places: inPart("settings").map(placeOf) };
  const work: readonly MenuPart[] = context.site.menu
    ? [
        {
          places: arrange(all, context.site.menu).flatMap(({ group, items: inside }) =>
            group === null ? inside.map(placeOf) : inOne(inside, group, Folder),
          ),
        },
      ]
    : [
        { title: daily, places: dailyParts.flatMap(placesOf) },
        { title: managed, places: managedParts.flatMap(placesOf) },
      ];
  const places = [...home, ...work.flatMap((part) => part.places)];
  // Closing the only group would hide most of what this person has.
  const fits =
    items.length <= mostAtOnce || places.filter((place) => "places" in place).length === 1;
  const menu = fits
    ? [...withOpenGroups(places), settings]
    : context.site.menu
      ? [{ places }, settings]
      : [{ places: home }, ...work, settings];
  return {
    replacement: replaced?.replacement && { name: replaced.replacement.page, replaces: replaced },
    firstPageName: first?.label ?? names.home,
    menu: menu.filter((part) => part.places.length > 0),
  };
}

/** Each group as a part of its own, under its name. What stood around it stays before and after it. */
function withOpenGroups(places: readonly (Place | PlaceGroup)[]): readonly MenuPart[] {
  const opened: { title?: string; places: Place[] }[] = [];
  for (const place of places) {
    const last = opened.at(-1);
    if ("places" in place) opened.push({ title: place.label, places: [...place.places] });
    else if (last && last.title === undefined) last.places.push(place);
    else opened.push({ places: [place] });
  }
  return opened;
}
