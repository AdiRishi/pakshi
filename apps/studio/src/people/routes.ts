import { createRoute } from "@tanstack/react-router";
import { Users } from "lucide-react";

import { readView } from "../listing/view.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/people",
  staticData: {
    menu: ({ site, t }) =>
      site.accounts
        ? [{ group: "daily", label: t("menu.people"), icon: Users, link: { to: "/people" } }]
        : [],
  },
});

const list = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: readView,
  component: lazyPage(() => import("./list-page.tsx"), "PeoplePage"),
});

const create = createRoute({
  getParentRoute: () => root,
  path: "new",
  component: lazyPage(() => import("./person-form.tsx"), "NewPersonPage"),
});

const one = createRoute({
  getParentRoute: () => root,
  path: "$id",
  component: lazyPage(() => import("./person-page.tsx"), "PersonPage"),
});

export const peopleRoute = root.addChildren([list, create, one]);
