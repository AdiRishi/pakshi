import { createRootRoute, createRoute } from "@tanstack/react-router";

import { Crash } from "./crash.tsx";
import { NotFound } from "./not-found.tsx";
import { Shell } from "./shell.tsx";

export const rootRoute = createRootRoute({ errorComponent: Crash });

/** Everything that needs somebody who has signed in. */
export const shellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "studio",
  component: Shell,
  notFoundComponent: NotFound,
  errorComponent: Crash,
});
