import { useRouter, type LinkProps } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Me } from "../api.ts";
import { useMe } from "./me.ts";
import { useSite, type Site } from "./site.ts";

export const groups = ["start", "website", "shop", "daily", "reports", "manage"] as const;

export interface MenuItem {
  readonly group: (typeof groups)[number];
  readonly label: string;
  /**
   * A route of the feature, with its params. The router's own type for it would need every route,
   * and each route has this menu in it.
   */
  readonly link: { readonly to: string; readonly params?: Readonly<Record<string, string>> };
  /** For the bar at the bottom of a phone. */
  readonly icon: LucideIcon;
  /** A hook that tells how many wait there. */
  readonly useWaiting?: () => number;
}

export interface MenuContext {
  readonly site: Site;
  /** What this person's role includes. */
  readonly areas: Me["areas"];
  readonly t: TFunction<"start">;
}

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** What a feature adds to the menu, for this site and this person. */
    menu?: (context: MenuContext) => readonly MenuItem[];
  }
}

export type ShownItem = Omit<MenuItem, "link"> & { readonly link: LinkProps };

/** Every item that this person can open, in the order of the groups. */
export function useMenu(): readonly ShownItem[] {
  const { t } = useTranslation("start");
  const site = useSite();
  const { areas } = useMe();
  const { routesById } = useRouter();
  const items = Object.values(routesById).flatMap(
    ({ options }) => options.staticData?.menu?.({ site, areas, t }) ?? [],
  );
  return groups.flatMap((group) =>
    items
      .filter((item) => item.group === group)
      .map(({ link, ...item }) => ({
        ...item,
        // SAFETY: Each feature names one of its own routes.
        link: link as LinkProps,
      })),
  );
}
