import { createRoute } from "@tanstack/react-router";
import { Settings2 } from "lucide-react";

import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import { hasSettings, isPageHere } from "./pages.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/settings",
  staticData: {
    isHere: hasSettings,
    menu: ({ t }) => [
      { part: "settings", label: t("menu.settings"), icon: Settings2, link: { to: "/settings" } },
    ],
  },
});

const index = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: lazyPage(() => import("./settings-page.tsx"), "SettingsPage"),
});

const payments = createRoute({
  getParentRoute: () => root,
  path: "payments",
  component: lazyPage(() => import("./payments-page.tsx"), "PaymentSettings"),
  staticData: { isHere: isPageHere.payments },
});

const delivery = createRoute({
  getParentRoute: () => root,
  path: "delivery",
  staticData: { isHere: isPageHere.delivery },
});

const deliveries = createRoute({
  getParentRoute: () => delivery,
  path: "/",
  component: lazyPage(() => import("./delivery/list-page.tsx"), "DeliveriesPage"),
});

const newDelivery = createRoute({
  getParentRoute: () => delivery,
  path: "new",
  component: lazyPage(() => import("./delivery/delivery-page.tsx"), "NewDelivery"),
});

const oneDelivery = createRoute({
  getParentRoute: () => delivery,
  path: "$id",
  component: lazyPage(() => import("./delivery/delivery-page.tsx"), "DeliveryPage"),
});

const emails = createRoute({
  getParentRoute: () => root,
  path: "emails",
  component: lazyPage(() => import("./emails-page.tsx"), "EmailSettings"),
  staticData: { isHere: isPageHere.emails },
});

const website = createRoute({
  getParentRoute: () => root,
  path: "website",
  component: lazyPage(() => import("./website-page.tsx"), "WebsiteSettings"),
  staticData: { isHere: isPageHere.website },
});

export const settingsRoute = root.addChildren([
  index,
  payments,
  delivery.addChildren([deliveries, newDelivery, oneDelivery]),
  emails,
  website,
]);
