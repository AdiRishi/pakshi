import { createRoute } from "@tanstack/react-router";

import { isPageHere } from "../settings/pages.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

export const teamRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/team",
  component: lazyPage(() => import("./team-page.tsx"), "TeamPage"),
  staticData: {
    isHere: isPageHere.team,
  },
});
