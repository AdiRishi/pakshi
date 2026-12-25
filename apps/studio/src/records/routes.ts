import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { Table2 } from "lucide-react";

import { readView } from "../listing/view.ts";
import { shellRoute } from "../shell/route.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/records/$collection",
  staticData: {
    menu: ({ site }) =>
      site.collections
        .filter(({ made }) => made === "records")
        .map(({ name, label }) => ({
          group: "daily",
          label,
          icon: Table2,
          link: { to: "/records/$collection", params: { collection: name } },
        })),
  },
});

const list = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: readView,
  component: lazyRouteComponent(() => import("./list-page.tsx"), "RecordsPage"),
});

const create = createRoute({
  getParentRoute: () => root,
  path: "new",
  component: lazyRouteComponent(() => import("./record-form.tsx"), "NewRecordPage"),
});

const one = createRoute({
  getParentRoute: () => root,
  path: "$id",
  component: lazyRouteComponent(() => import("./record-page.tsx"), "RecordPage"),
});

export const recordsRoute = root.addChildren([list, create, one]);
