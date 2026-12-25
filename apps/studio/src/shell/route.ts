import { createRootRoute, createRoute } from "@tanstack/react-router";

import { Crash } from "./crash.tsx";
import { NotFound } from "./not-found.tsx";
import { Shell } from "./shell.tsx";
import { SignOut } from "./sign-out.tsx";

export const rootRoute = createRootRoute({ errorComponent: Crash });

/** Everything that needs somebody who has signed in. */
export const shellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "studio",
  component: Shell,
  errorComponent: Crash,
});

export const signOutRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/sign-out",
  component: SignOut,
});

/** Any other address, with the menu still there to go on from. */
export const elsewhereRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "$",
  component: NotFound,
});
