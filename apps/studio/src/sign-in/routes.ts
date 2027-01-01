import { createRoute } from "@tanstack/react-router";

import { lazyPage } from "../shell/part.ts";
import { rootRoute } from "../shell/route.ts";

export const successionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/succession",
  component: lazyPage(() => import("./new-account.tsx"), "AcceptSuccession"),
});

export const invitationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invitation",
  component: lazyPage(() => import("./new-account.tsx"), "AcceptInvitation"),
});

export const newPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/new-password",
  component: lazyPage(() => import("./new-account.tsx"), "NewPassword"),
});
