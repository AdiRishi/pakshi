import { createRoute } from "@tanstack/react-router";
import { Plus, Settings2, UserPlus } from "lucide-react";
import * as z from "zod/mini";

import { readActivityAddress } from "../activity/address.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import { hasSettings, isPageHere } from "./pages.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/settings",
  staticData: {
    isHere: hasSettings,
    menu: ({ names }) => [
      { part: "settings", label: names.settings, icon: Settings2, link: { to: "/settings" } },
    ],
  },
});

const index = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: lazyPage(() => import("./settings-page.tsx"), "SettingsPage"),
});

const connections = createRoute({
  getParentRoute: () => root,
  path: "connections",
  component: lazyPage(() => import("./connections-page.tsx"), "ConnectionsPage"),
  staticData: { isHere: isPageHere.connections },
});

const languages = createRoute({
  getParentRoute: () => root,
  path: "languages",
  component: lazyPage(() => import("./languages-page.tsx"), "LanguagesPage"),
  staticData: { isHere: isPageHere.languages },
});

const markets = createRoute({
  getParentRoute: () => root,
  path: "markets",
  staticData: {
    isHere: isPageHere.markets,
    beginnings: ({ names }) => [
      {
        id: "market",
        label: names.market,
        icon: Plus,
        link: () => ({ to: "/settings/markets/new" }),
      },
    ],
  },
});

const allMarkets = createRoute({
  getParentRoute: () => markets,
  path: "/",
  component: lazyPage(() => import("./markets/list-page.tsx"), "MarketsPage"),
});

const newMarket = createRoute({
  getParentRoute: () => markets,
  path: "new",
  component: lazyPage(() => import("./markets/market-page.tsx"), "NewMarket"),
});

const oneMarket = createRoute({
  getParentRoute: () => markets,
  path: "$id",
  component: lazyPage(() => import("./markets/market-page.tsx"), "MarketPage"),
});

const delivery = createRoute({
  getParentRoute: () => root,
  path: "delivery",
  staticData: {
    isHere: isPageHere.delivery,
    beginnings: ({ names }) => [
      {
        id: "delivery",
        label: names.delivery,
        icon: Plus,
        link: () => ({ to: "/settings/delivery/new" }),
      },
    ],
  },
});

// The usual market if it is left out.
const market = z.catch(z.optional(z.string()), undefined);

const deliveries = createRoute({
  getParentRoute: () => delivery,
  path: "/",
  validateSearch: z.object({ market }),
  component: lazyPage(() => import("./delivery/list-page.tsx"), "DeliveriesPage"),
});

const newDelivery = createRoute({
  getParentRoute: () => delivery,
  path: "new",
  validateSearch: z.object({
    market,
    /** A country or a zone that has no delivery yet. */
    to: z.catch(z.optional(z.string()), undefined),
    /** The place where buyers collect it. */
    location: z.catch(z.optional(z.string()), undefined),
  }),
  component: lazyPage(() => import("./delivery/delivery-page.tsx"), "NewDelivery"),
});

const courier = createRoute({
  getParentRoute: () => delivery,
  path: "courier",
  component: lazyPage(() => import("./delivery/courier-page.tsx"), "CourierPage"),
});

const newZone = createRoute({
  getParentRoute: () => delivery,
  path: "zones/new",
  component: lazyPage(() => import("./delivery/zone-page.tsx"), "NewZone"),
});

const oneZone = createRoute({
  getParentRoute: () => delivery,
  path: "zones/$id",
  component: lazyPage(() => import("./delivery/zone-page.tsx"), "ZonePage"),
});

const oneDelivery = createRoute({
  getParentRoute: () => delivery,
  path: "$id",
  component: lazyPage(() => import("./delivery/delivery-page.tsx"), "DeliveryPage"),
});

const locations = createRoute({
  getParentRoute: () => root,
  path: "locations",
  staticData: { isHere: isPageHere.locations },
});

const allLocations = createRoute({
  getParentRoute: () => locations,
  path: "/",
  component: lazyPage(() => import("./locations/list-page.tsx"), "LocationsPage"),
});

const newLocation = createRoute({
  getParentRoute: () => locations,
  path: "new",
  component: lazyPage(() => import("./locations/location-page.tsx"), "NewLocation"),
});

const oneLocation = createRoute({
  getParentRoute: () => locations,
  path: "$id",
  component: lazyPage(() => import("./locations/location-page.tsx"), "LocationPage"),
});

const ways = createRoute({
  getParentRoute: () => root,
  path: "ways",
  staticData: { isHere: isPageHere.ways },
});

const allWays = createRoute({
  getParentRoute: () => ways,
  path: "/",
  component: lazyPage(() => import("./ways/methods-page.tsx"), "MethodsPage"),
});

const cash = createRoute({
  getParentRoute: () => ways,
  path: "cash",
  component: lazyPage(() => import("./ways/cash-page.tsx"), "CashPage"),
  staticData: { isHere: ({ site, can }) => site.shop !== null && can("settings.edit") },
});

const invoices = createRoute({
  getParentRoute: () => root,
  path: "invoices",
  staticData: { isHere: isPageHere.invoices },
});

const issuers = createRoute({
  getParentRoute: () => invoices,
  path: "/",
  component: lazyPage(() => import("./invoices/invoices-page.tsx"), "InvoiceSettings"),
});

const newIssuer = createRoute({
  getParentRoute: () => invoices,
  path: "new",
  component: lazyPage(() => import("./invoices/invoices-page.tsx"), "NewIssuer"),
});

const oneIssuer = createRoute({
  getParentRoute: () => invoices,
  path: "$id",
  component: lazyPage(() => import("./invoices/invoices-page.tsx"), "OneIssuer"),
});

const editIssuer = createRoute({
  getParentRoute: () => invoices,
  path: "$id/edit",
  component: lazyPage(() => import("./invoices/invoices-page.tsx"), "EditIssuer"),
});

const tax = createRoute({
  getParentRoute: () => root,
  path: "tax",
  staticData: { isHere: isPageHere.tax },
});

const taxPlaces = createRoute({
  getParentRoute: () => tax,
  path: "/",
  component: lazyPage(() => import("./tax/tax-page.tsx"), "TaxSettings"),
});

const taxPlace = createRoute({ getParentRoute: () => tax, path: "$place" });

const taxRates = createRoute({
  getParentRoute: () => taxPlace,
  path: "/",
  component: lazyPage(() => import("./tax/tax-page.tsx"), "OnePlace"),
});

const taxRate = createRoute({
  getParentRoute: () => taxPlace,
  path: "rate",
  // Without a kind it is the rate of most goods.
  validateSearch: z.object({ kind: z.catch(z.optional(z.string()), undefined) }),
  component: lazyPage(() => import("./tax/rate-page.tsx"), "KindPage"),
});

const newTaxKind = createRoute({
  getParentRoute: () => taxPlace,
  path: "new",
  component: lazyPage(() => import("./tax/rate-page.tsx"), "NewKind"),
});

const apps = createRoute({
  getParentRoute: () => root,
  path: "apps",
  staticData: { isHere: isPageHere.apps },
});

const allApps = createRoute({
  getParentRoute: () => apps,
  path: "/",
  component: lazyPage(() => import("./apps/list-page.tsx"), "AppsPage"),
});

const oneApp = createRoute({
  getParentRoute: () => apps,
  path: "$name",
  validateSearch: z.object({ fromHome: z.catch(z.optional(z.literal(true)), undefined) }),
  component: lazyPage(() => import("./apps/app-page.tsx"), "AppPage"),
});

const team = createRoute({
  getParentRoute: () => root,
  path: "team",
  staticData: {
    isHere: isPageHere.team,
    beginnings: ({ names }) => [
      {
        id: "colleague",
        label: names.colleague,
        icon: UserPlus,
        link: () => ({ to: "/settings/team", search: { invites: true } }),
      },
    ],
  },
});

const everybody = createRoute({
  getParentRoute: () => team,
  path: "/",
  // Somebody invites a colleague, which they can begin from anywhere.
  validateSearch: z.object({
    invites: z.catch(z.optional(z.literal([true, "owner"])), undefined),
    recovery: z.catch(z.optional(z.literal(true)), undefined),
  }),
  component: lazyPage(() => import("./team/team-page.tsx"), "TeamPage"),
});

const colleague = createRoute({
  getParentRoute: () => team,
  path: "$id",
  component: lazyPage(() => import("./team/assignments/person-page.tsx"), "PersonPage"),
});

const releaseReview = createRoute({
  getParentRoute: () => team,
  path: "releases/$release",
  component: lazyPage(() => import("./team/release/review-page.tsx"), "ReleaseReview"),
});

const roles = createRoute({
  getParentRoute: () => root,
  path: "roles",
  staticData: {
    isHere: isPageHere.roles,
    beginnings: ({ names }) => [
      { id: "role", label: names.role, icon: Plus, link: () => ({ to: "/settings/roles/new" }) },
    ],
  },
});

const allRoles = createRoute({
  getParentRoute: () => roles,
  path: "/",
  component: lazyPage(() => import("./team/roles-page.tsx"), "RolesPage"),
});

const newRole = createRoute({
  getParentRoute: () => roles,
  path: "new",
  // The role that it starts from.
  validateSearch: z.object({ from: z.catch(z.optional(z.string()), undefined) }),
  component: lazyPage(() => import("./team/role-page.tsx"), "NewRole"),
});

const oneRole = createRoute({
  getParentRoute: () => roles,
  path: "$id",
  component: lazyPage(() => import("./team/role-page.tsx"), "RolePage"),
});

const website = createRoute({
  getParentRoute: () => root,
  path: "website",
  component: lazyPage(() => import("./website-page.tsx"), "WebsiteSettings"),
  staticData: { isHere: isPageHere.website },
});

const activity = createRoute({
  getParentRoute: () => root,
  path: "activity",
  validateSearch: readActivityAddress,
  component: lazyPage(() => import("../activity/activity-page.tsx"), "ActivityPage"),
  staticData: { isHere: isPageHere.activity },
});

export const settingsRoute = root.addChildren([
  index,
  connections,
  languages,
  invoices.addChildren([issuers, newIssuer, oneIssuer, editIssuer]),
  ways.addChildren([allWays, cash]),
  tax.addChildren([taxPlaces, taxPlace.addChildren([taxRates, taxRate, newTaxKind])]),
  locations.addChildren([allLocations, newLocation, oneLocation]),
  markets.addChildren([allMarkets, newMarket, oneMarket]),
  delivery.addChildren([deliveries, newDelivery, courier, newZone, oneZone, oneDelivery]),
  apps.addChildren([allApps, oneApp]),
  team.addChildren([everybody, colleague, releaseReview]),
  roles.addChildren([allRoles, newRole, oneRole]),
  website,
  activity,
]);
