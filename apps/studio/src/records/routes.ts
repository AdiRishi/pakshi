import { createRoute } from "@tanstack/react-router";
import { ClipboardList, Table2 } from "lucide-react";

import { readAddress } from "../lists/address.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import { useWaiting } from "../shell/waiting.ts";

/** Records and forms. Visitors fill in a form, and staff only read what they sent. */
const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/records/$collection",
  staticData: {
    menu: ({ site }) =>
      site.collections
        .filter(({ made }) => made === "records" || made === "form")
        .map(({ name, label, made, todo }) => ({
          part: "records",
          label,
          icon: made === "form" ? ClipboardList : Table2,
          link: { to: "/records/$collection", params: { collection: name } },
          ...(todo && { useWaiting: () => useWaiting("collection", name) ?? 0 }),
        })),
  },
});

const list = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: readAddress,
  component: lazyPage(() => import("./list-page.tsx"), "RecordsPage"),
});

const create = createRoute({
  getParentRoute: () => root,
  path: "new",
  component: lazyPage(() => import("./record-page.tsx"), "NewRecordPage"),
});

const settings = createRoute({
  getParentRoute: () => root,
  path: "settings",
  component: lazyPage(() => import("./settings-page.tsx"), "FormSettings"),
});

const one = createRoute({
  getParentRoute: () => root,
  path: "$id",
  component: lazyPage(() => import("./record-page.tsx"), "RecordPage"),
});

export const recordsRoute = root.addChildren([list, create, settings, one]);
