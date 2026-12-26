import { createRoute } from "@tanstack/react-router";
import { Images } from "lucide-react";

import { readAddress } from "../lists/address.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import type { Site } from "../shell/site.ts";

const hasContent = ({ collections }: Site) =>
  collections.some(({ made }) => made === "content" || made === "single");

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/media",
  staticData: {
    isHere: ({ site }) => hasContent(site),
    menu: ({ names }) => [
      { part: "website", page: "media", label: names.media, icon: Images, link: { to: "/media" } },
    ],
  },
});

const list = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: readAddress,
  component: lazyPage(() => import("./library-page.tsx"), "LibraryPage"),
});

const one = createRoute({
  getParentRoute: () => root,
  path: "$id",
  component: lazyPage(() => import("./medium-page.tsx"), "MediumPage"),
});

export const mediaRoute = root.addChildren([list, one]);
