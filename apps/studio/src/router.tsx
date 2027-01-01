import { createRouter } from "@tanstack/react-router";

import { contentRoute, overviewRoute, translationsRoute } from "./content/routes.tsx";
import { emailsRoute } from "./emails/routes.ts";
import { homeRoute } from "./home/routes.ts";
import { meRoute } from "./me/routes.ts";
import { mediaRoute } from "./media/routes.ts";
import { menusRoute } from "./menus/routes.ts";
import { moneyRoute } from "./money/routes.ts";
import { oldAddressesRoute } from "./old-addresses/routes.ts";
import { ownPagesRoute } from "./own/routes.ts";
import { peopleRoute } from "./people/routes.ts";
import { recordsRoute } from "./records/routes.ts";
import { reportsRoute, usageRoute, visitsRoute } from "./reports/routes.ts";
import { settingsRoute } from "./settings/routes.ts";
import { Crash } from "./shell/crash.tsx";
import { elsewhereRoute, rootRoute, shellRoute, signOutRoute } from "./shell/route.ts";
import { ordersRoute, shopRoute, stockRoute } from "./shop/routes.ts";
import { invitationRoute, newPasswordRoute, successionRoute } from "./sign-in/routes.ts";

/** One line for each part of Studio. Its route says what it adds to the menu, in this order. */
const routeTree = rootRoute.addChildren([
  invitationRoute,
  successionRoute,
  newPasswordRoute,
  shellRoute.addChildren([
    homeRoute,
    overviewRoute,
    contentRoute,
    translationsRoute,
    menusRoute,
    mediaRoute,
    oldAddressesRoute,
    ordersRoute,
    stockRoute,
    shopRoute,
    recordsRoute,
    moneyRoute,
    peopleRoute,
    emailsRoute,
    visitsRoute,
    usageRoute,
    reportsRoute,
    ownPagesRoute,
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
