import { createRoute } from "@tanstack/react-router";
import { Banknote } from "lucide-react";

import { readView } from "../listing/view.ts";
import { readAddress } from "../lists/address.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import { useWaiting } from "../shell/waiting.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/payments",
  staticData: {
    isHere: ({ site }) => site.payments,
    menu: ({ t }) => [
      {
        part: "payments",
        label: t("menu.payments"),
        icon: Banknote,
        link: { to: "/payments" },
        useWaiting: () => useWaiting("payments") ?? 0,
      },
    ],
  },
});

const list = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: readView,
  component: lazyPage(() => import("./payments-page.tsx"), "PaymentsPage"),
});

const one = createRoute({
  getParentRoute: () => root,
  path: "$id",
  component: lazyPage(() => import("./payment-page.tsx"), "PaymentPage"),
});

const memberships = createRoute({
  getParentRoute: () => root,
  path: "memberships",
  validateSearch: readView,
  component: lazyPage(() => import("./memberships-page.tsx"), "MembershipsPage"),
});

const membership = createRoute({
  getParentRoute: () => root,
  path: "memberships/$id",
  component: lazyPage(() => import("./membership-page.tsx"), "MembershipPage"),
});

const invoices = createRoute({
  getParentRoute: () => root,
  path: "invoices",
  validateSearch: readAddress,
  component: lazyPage(() => import("../invoices/list-page.tsx"), "InvoicesPage"),
});

const invoice = createRoute({
  getParentRoute: () => root,
  path: "invoices/$id",
  component: lazyPage(() => import("../invoices/invoice-page.tsx"), "InvoicePage"),
});

export const moneyRoute = root.addChildren([list, memberships, membership, invoices, invoice, one]);
