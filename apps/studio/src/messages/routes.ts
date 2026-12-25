import { useQuery } from "@tanstack/react-query";
import { createRoute } from "@tanstack/react-router";
import { Mail } from "lucide-react";

import { readView } from "../listing/view.ts";
import { countsQuery } from "../records/data.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

const waitingIn = (form: string) =>
  function useWaiting() {
    return useQuery(countsQuery).data?.find(({ collection }) => collection === form)?.count ?? 0;
  };

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/messages",
  staticData: {
    menu: ({ site }) =>
      site.collections
        .filter(({ made }) => made === "form")
        .map(({ name, label }) => ({
          group: "daily",
          label,
          icon: Mail,
          link: { to: "/messages/$form", params: { form: name } },
          useWaiting: waitingIn(name),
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
