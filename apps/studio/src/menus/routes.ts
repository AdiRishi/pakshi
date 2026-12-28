import { createRoute } from "@tanstack/react-router";
import { ListTree } from "lucide-react";
import * as z from "zod/mini";

import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/menus",
  /** The language in which somebody looks at a menu. */
  validateSearch: z.object({ language: z.catch(z.optional(z.string()), undefined) }),
  staticData: {
    isHere: ({ opens }) => opens("menus"),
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
