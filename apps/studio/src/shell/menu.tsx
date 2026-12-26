import type { Place } from "@repo/ui";
import {
  Link,
  useLocation,
  useMatches,
  useRouter,
  type AnyRoute,
  type LinkProps,
} from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { ChartNoAxesColumn, FileText, Package, Table2, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { useWords } from "../i18n/words.ts";
import { useCan } from "./me.ts";
import { useSite, type Site } from "./site.ts";
import { words } from "./words.ts";

/** What the menu consists of, in its order. */
const parts = [
  "home",
  "orders",
  "products",
  "people",
  "records",
  "website",
  "payments",
  "reports",
  "settings",
] as const;

export interface MenuItem {
  readonly part: (typeof parts)[number];
  readonly label: string;
  /**
   * A route of the feature, with its params. The router's own type for it would need every route,
   * and each route has this menu in it.
   */
  readonly link: { readonly to: string; readonly params?: Readonly<Record<string, string>> };
  readonly icon: LucideIcon;
  /** A hook that tells how many wait there. */
  readonly useWaiting?: () => number;
}

export interface PageContext {
  readonly site: Site;
  /** What this person may do. */
  readonly can: ReturnType<typeof useCan>;
}

export interface MenuContext extends PageContext {
  readonly t: TFunction<"start">;
}

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** Whether this site has the page and this person's role includes it. Without it, both do. */
    isHere?: (context: PageContext) => boolean;
    /** What a feature adds to the menu, for this site and this person. */
    menu?: (context: MenuContext) => readonly MenuItem[];
  }
}

/** Who opens Studio, and what the site has for them. */
function usePageContext(): PageContext {
  const site = useSite();
  const can = useCan();
  return useMemo(() => ({ site, can }), [site, can]);
}

/** Everything that this person can open, in the order of the parts. */
export function useMenuItems(): readonly MenuItem[] {
  return useItemsFor(usePageContext());
}

function useItemsFor({ site, can }: PageContext): readonly MenuItem[] {
  const { t } = useTranslation("start");
  const { routesById } = useRouter();
  return useMemo(() => {
    const items = Object.values(routesById).flatMap(({ options: { staticData } }) =>
      staticData?.isHere?.({ site, can }) === false
        ? []
        : (staticData?.menu?.({ site, can, t }) ?? []),
    );
    return parts.flatMap((part) => items.filter((item) => item.part === part));
  }, [routesById, site, can, t]);
}

/** Gives a function that says whether a page of Studio is there for this person. */
export function useMayOpen() {
  const site = useSite();
  const can = useCan();
  const { routesByPath } = useRouter();
  return (to: keyof typeof routesByPath) => {
    let route: AnyRoute | undefined = routesByPath[to];
    for (; route; route = route.parentRoute) {
      if (route.options.staticData?.isHere?.({ site, can }) === false) return false;
    }
    return true;
  };
}

/** Whether the page that is open is there for this person. The server refuses its data anyway. */
export function useIsHere() {
  const site = useSite();
  const can = useCan();
  return useMatches({
    select: (matches) =>
      matches.every(({ staticData }) => staticData.isHere?.({ site, can }) !== false),
  });
}

/** With more than this, the pages of a part show only while somebody is in it. */
const mostAtOnce = 8;
/** With more lists than this, those that nobody waits in stand together. */
const mostLists = 3;

// SAFETY: Each feature names one of its own routes.
export const linkTo = ({ link }: Pick<MenuItem, "link">) => link as LinkProps;

/** The menu as a tree. An owner sees one line for the website, and an editor all of its pages. */
export const useMenu = () => useMenuFor(usePageContext());

/** The menu that somebody with other permissions gets. */
export function useMenuFor(context: PageContext): readonly Place[] {
  const { t } = useTranslation("start");
  const items = useItemsFor(context);
  const router = useRouter();
  const { pathname } = useLocation();
  const { allProducts, daily, website, reports } = useWords(words);

  const isOpen = (item: MenuItem) => {
    const to = router.buildLocation(linkTo(item)).pathname;
    return pathname === to || pathname.startsWith(`${to}/`);
  };
  const placeOf = (item: MenuItem): Place => ({
    label: item.label,
    link: <Link {...linkTo(item)} activeOptions={{ exact: item.link.to === "/" }} />,
    icon: <item.icon aria-hidden />,
    useCount: item.useWaiting,
  });

  const inOne = (
    inside: readonly MenuItem[],
    label: string,
    Icon: LucideIcon,
  ): readonly Place[] => {
    const [first] = inside;
    if (!first || inside.length === 1) return inside.map(placeOf);
    return [
      {
        label,
        link: <Link {...linkTo(first)} />,
        icon: <Icon aria-hidden />,
        isUnfolded: items.length <= mostAtOnce || inside.some(isOpen),
        places: inside.map((item) => ({
          ...placeOf(item),
          // The first of them would have the name of the part again.
          label: item.label === label ? allProducts : item.label,
        })),
      },
    ];
  };

  return parts.flatMap((part) => {
    const inside = items.filter((item) => item.part === part);
    if (part === "products") return inOne(inside, t("menu.products"), Package);
    if (part === "website") return inOne(inside, website, FileText);
    if (part === "reports") return inOne(inside, reports, ChartNoAxesColumn);
    if (part === "records" && inside.length > mostLists) {
      return [
        ...inside.filter(({ useWaiting }) => useWaiting).map(placeOf),
        ...inOne(
          inside.filter(({ useWaiting }) => !useWaiting),
          daily,
          Table2,
        ),
      ];
    }
    return inside.map(placeOf);
  });
}
