import { createRootRoute, createRoute } from "@tanstack/react-router";
import * as z from "zod/mini";

import { Crash } from "./crash.tsx";
import { roleLookedAt } from "./looked-at.ts";
import { NotFound } from "./not-found.tsx";
import { Shell } from "./shell.tsx";
import { SignOut } from "./sign-out.tsx";

export const rootRoute = createRootRoute({
  errorComponent: Crash,
  /** The role that an owner looks at Studio with. */
  validateSearch: z.object({ as: z.catch(z.optional(z.string()), undefined) }),
  search: {
    // Every link has it, so that a new tab shows the same role.
    middlewares: [({ search, next }) => ({ ...next(search), as: roleLookedAt() ?? undefined })],
  },
});

/** Everything that needs somebody who has signed in. */
export const shellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "studio",
  validateSearch: z.object({ standard: z.catch(z.optional(z.literal(true)), undefined) }),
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
