import { createRoute } from "@tanstack/react-router";
import { Mail } from "lucide-react";

import { readView } from "../listing/view.ts";
import { useWaitingIn } from "../records/data.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/messages",
  staticData: {
    menu: ({ site }) =>
      site.collections
        .filter(({ made }) => made === "form")
        .map(({ name, label }) => ({
          part: "records",
          label,
          icon: Mail,
          link: { to: "/messages/$form", params: { form: name } },
          useWaiting: () => useWaitingIn(name),
        })),
  },
});

const list = createRoute({
  getParentRoute: () => root,
  path: "$form",
  validateSearch: readView,
  component: lazyPage(() => import("./list-page.tsx"), "MessagesPage"),
});

const questions = createRoute({
  getParentRoute: () => root,
  path: "$form/questions",
  component: lazyPage(() => import("./questions-page.tsx"), "QuestionsPage"),
});

const one = createRoute({
  getParentRoute: () => root,
  path: "$form/$id",
  component: lazyPage(() => import("./message-page.tsx"), "MessagePage"),
});

export const messagesRoute = root.addChildren([list, questions, one]);
