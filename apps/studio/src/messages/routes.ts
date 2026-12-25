import { useQuery } from "@tanstack/react-query";
import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { Mail } from "lucide-react";

import { readView } from "../listing/view.ts";
import { countsQuery } from "../records/data.ts";
import { shellRoute } from "../shell/route.ts";

const useNewMessages = () =>
  useQuery(countsQuery).data?.reduce((sum, { count }) => sum + count, 0) ?? 0;

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/messages",
  staticData: {
    menu: ({ site, t }) =>
      site.collections.some(({ made }) => made === "form")
        ? [
            {
              group: "daily",
              label: t("messages.title"),
              icon: Mail,
              link: { to: "/messages" },
              useWaiting: useNewMessages,
            },
          ]
        : [],
  },
});

const start = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: lazyRouteComponent(() => import("./list-page.tsx"), "MessagesStart"),
});

const list = createRoute({
  getParentRoute: () => root,
  path: "$form",
  validateSearch: readView,
  component: lazyRouteComponent(() => import("./list-page.tsx"), "MessagesPage"),
});

const questions = createRoute({
  getParentRoute: () => root,
  path: "$form/questions",
  component: lazyRouteComponent(() => import("./questions-page.tsx"), "QuestionsPage"),
});

const one = createRoute({
  getParentRoute: () => root,
  path: "$form/$id",
  component: lazyRouteComponent(() => import("./message-page.tsx"), "MessagePage"),
});

export const messagesRoute = root.addChildren([start, list, questions, one]);
