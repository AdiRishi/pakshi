import { createRoute } from "@tanstack/react-router";
import { UserPlus, Users } from "lucide-react";
import * as z from "zod/mini";

import { readAddress } from "../lists/address.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/people",
  staticData: {
    menu: ({ opens, names }) =>
      opens("people")
        ? [
            {
              part: "people",
              page: "people",
              label: names.people,
              icon: Users,
              link: { to: "/people" },
            },
          ]
        : [],
    beginnings: ({ opens, can, newOne, site }) =>
      opens("people") && can("people.edit") && site.accounts?.join !== "app"
        ? [
            {
              id: "person",
              label: newOne("people"),
              icon: UserPlus,
              link: () => ({ to: "/people/new" }),
            },
          ]
        : [],
  },
});

const list = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: readAddress,
  component: lazyPage(() => import("./list-page.tsx"), "PeoplePage"),
});

const create = createRoute({
  getParentRoute: () => root,
  path: "new",
  validateSearch: z.object({ name: z.catch(z.optional(z.string()), undefined) }),
  component: lazyPage(() => import("./new-person.tsx"), "NewPersonPage"),
});

const groups = createRoute({
  getParentRoute: () => root,
  path: "groups",
  component: lazyPage(() => import("./groups-page.tsx"), "GroupsPage"),
});

const one = createRoute({
  getParentRoute: () => root,
  path: "$id",
  component: lazyPage(() => import("./person-page.tsx"), "PersonPage"),
});

export const peopleRoute = root.addChildren([list, create, groups, one]);
