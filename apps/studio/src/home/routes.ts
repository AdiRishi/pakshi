import { createRoute } from "@tanstack/react-router";
import { House } from "lucide-react";
import * as z from "zod/mini";

import { homeLink } from "../shell/places.ts";
import { shellRoute } from "../shell/route.ts";
import { HomePage } from "./home-page.tsx";

export const homeRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/",
  validateSearch: z.object({ home: z.catch(z.optional(z.boolean()), undefined) }),
  component: HomePage,
  staticData: {
    menu: ({ names, site }) => [
      { part: "home", label: names.home, icon: House, link: homeLink(site) },
    ],
  },
});
