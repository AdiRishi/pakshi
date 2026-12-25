import { createRoute } from "@tanstack/react-router";

import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

export const meRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/me",
  component: lazyPage(() => import("./account-page.tsx"), "AccountPage"),
});
