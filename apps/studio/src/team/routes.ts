import { createRoute } from "@tanstack/react-router";
import { Users } from "lucide-react";

import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

export const teamRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/team",
  component: lazyPage(() => import("./team-page.tsx"), "TeamPage"),
  staticData: {
    menu: ({ areas, t }) =>
      areas.includes("team")
        ? [{ group: "manage", label: t("team.title"), icon: Users, link: { to: "/team" } }]
        : [],
  },
});
