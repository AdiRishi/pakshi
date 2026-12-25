import { createRoute } from "@tanstack/react-router";
import { Users } from "lucide-react";

import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

export const teamRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/team",
  component: lazyPage(() => import("./team-page.tsx"), "TeamPage"),
  staticData: {
    isHere: ({ areas }) => areas.includes("team"),
    menu: ({ t }) => [
      { part: "settings", label: t("menu.team"), icon: Users, link: { to: "/team" } },
    ],
  },
});
