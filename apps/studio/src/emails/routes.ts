import { createRoute } from "@tanstack/react-router";
import { Mail } from "lucide-react";
import * as z from "zod/mini";

import { readAddress } from "../lists/address.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

/** Site emails, shared drafts and delivery history. */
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

const send = z.object({
  communication: z.catch(z.optional(z.string().check(z.minLength(1))), undefined),
});

const history = createRoute({
  getParentRoute: () => root,
  path: "history",
  validateSearch: (search: Parameters<typeof readAddress>[0] & z.input<typeof send>) => ({
    ...readAddress(search),
    ...send.parse(search),
  }),
  component: lazyPage(() => import("./history-page.tsx"), "EmailHistoryPage"),
});

const drafts = createRoute({
  getParentRoute: () => root,
  path: "drafts",
  component: lazyPage(() => import("./drafts-page.tsx"), "DraftsPage"),
});

const draft = createRoute({
  getParentRoute: () => root,
  path: "drafts/$id",
  component: lazyPage(() => import("./draft-page.tsx"), "DraftPage"),
});

const one = createRoute({
  getParentRoute: () => root,
  path: "$id",
  validateSearch: z.object({ language: z.catch(z.optional(z.string()), undefined) }),
  component: lazyPage(() => import("./email-page.tsx"), "EmailPage"),
});

export const emailsRoute = root.addChildren([list, drafts, draft, history, one]);
