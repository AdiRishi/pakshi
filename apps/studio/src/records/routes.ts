import { createRoute } from "@tanstack/react-router";
import { ClipboardList, Plus, Table2 } from "lucide-react";
import * as z from "zod/mini";

import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import { useWaiting } from "../shell/waiting.ts";
import { readRecordsAddress } from "./look.ts";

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
    beginnings: ({ site, names }) =>
      site.collections
        .filter(({ made, can }) => made === "records" && can.create)
        .map(({ name, label }) => ({
          id: `in ${name}`,
          label: names.newIn(label),
          icon: Plus,
          link: () => ({ to: "/records/$collection/new", params: { collection: name } }),
        })),
  },
});

const list = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: readRecordsAddress,
  component: lazyPage(() => import("./list-page.tsx"), "RecordsPage"),
});

const create = createRoute({
  getParentRoute: () => root,
  path: "new",
  /** What it starts with, such as the time in a calendar that somebody pressed on. */
  validateSearch: z.object({
    values: z.catch(z.optional(z.record(z.string(), z.json())), undefined),
  }),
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
