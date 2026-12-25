import { createRoute } from "@tanstack/react-router";
import { Table2 } from "lucide-react";

import { readView } from "../listing/view.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import { useWaitingIn } from "./data.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/records/$collection",
  staticData: {
    menu: ({ site }) =>
      site.collections
        .filter(({ made }) => made === "records")
        .map(({ name, label, waiting }) => ({
          part: "records",
          label,
          icon: Table2,
          link: { to: "/records/$collection", params: { collection: name } },
          ...(waiting && { useWaiting: () => useWaitingIn(name) }),
        })),
  },
});

const list = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: readView,
  component: lazyPage(() => import("./list-page.tsx"), "RecordsPage"),
});

const create = createRoute({
  getParentRoute: () => root,
  path: "new",
  component: lazyPage(() => import("./record-form.tsx"), "NewRecordPage"),
});

const one = createRoute({
  getParentRoute: () => root,
  path: "$id",
  component: lazyPage(() => import("./record-page.tsx"), "RecordPage"),
});

export const recordsRoute = root.addChildren([list, create, one]);
