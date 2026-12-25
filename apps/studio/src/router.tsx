import { createRouter } from "@tanstack/react-router";

import { contentRoute } from "./content/routes.tsx";
import { meRoute } from "./me/routes.ts";
import { messagesRoute } from "./messages/routes.ts";
import { moneyRoute } from "./money/routes.ts";
import { peopleRoute } from "./people/routes.ts";
import { recordsRoute } from "./records/routes.ts";
import { reportsRoute } from "./reports/routes.ts";
import { settingsRoute } from "./settings/routes.ts";
import { Crash } from "./shell/crash.tsx";
import { elsewhereRoute, rootRoute, shellRoute, signOutRoute } from "./shell/route.ts";
import { shopRoute } from "./shop/routes.ts";
import { invitationRoute, newPasswordRoute } from "./sign-in/routes.ts";
import { teamRoute } from "./team/routes.ts";
import { todayRoute } from "./today/routes.ts";

/** One line for each part of Studio. Its route says what it adds to the menu, in this order. */
const routeTree = rootRoute.addChildren([
  invitationRoute,
  newPasswordRoute,
  shellRoute.addChildren([
    todayRoute,
    contentRoute,
    shopRoute,
    recordsRoute,
    messagesRoute,
    moneyRoute,
    peopleRoute,
    reportsRoute,
    teamRoute,
    settingsRoute,
    meRoute,
    signOutRoute,
    elsewhereRoute,
  ]),
]);

export const createStudioRouter = () =>
  createRouter({
    routeTree,
    basepath: "/studio",
    scrollRestoration: true,
    // Beside the menu, so that somebody can go on elsewhere.
    defaultErrorComponent: Crash,
  });

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createStudioRouter>;
  }
}
