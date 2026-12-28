import { createRoute } from "@tanstack/react-router";
import { Mail } from "lucide-react";
import * as z from "zod/mini";

import { readAddress } from "../lists/address.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

/** What the website sends by itself, and what became of it. */
const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/emails",
  staticData: {
    isHere: ({ can }) => can("settings.edit"),
    menu: ({ names }) => [
      { part: "emails", label: names.emails, icon: Mail, link: { to: "/emails" } },
    ],
  },
});

const list = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: readAddress,
  component: lazyPage(() => import("./list-page.tsx"), "EmailsPage"),
});

const history = createRoute({
  getParentRoute: () => root,
  path: "history",
  validateSearch: readAddress,
  component: lazyPage(() => import("./history-page.tsx"), "EmailHistoryPage"),
});

const one = createRoute({
  getParentRoute: () => root,
  path: "$id",
  validateSearch: z.object({ language: z.catch(z.optional(z.string()), undefined) }),
  component: lazyPage(() => import("./email-page.tsx"), "EmailPage"),
});

export const emailsRoute = root.addChildren([list, history, one]);
