import { createRoute } from "@tanstack/react-router";
import { ListTree } from "lucide-react";

import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/menus",
  staticData: {
    isHere: ({ site, can }) => site.menus.length > 0 && can("website.read"),
    menu: ({ names }) => [
      {
        part: "website",
        page: "menus",
        label: names.menus,
        icon: ListTree,
        link: { to: "/menus" },
      },
    ],
  },
});

const first = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: lazyPage(() => import("./menu-page.tsx"), "FirstMenu"),
});

const one = createRoute({
  getParentRoute: () => root,
  path: "$name",
  component: lazyPage(() => import("./menu-page.tsx"), "MenuPage"),
});

export const menusRoute = root.addChildren([first, one]);
