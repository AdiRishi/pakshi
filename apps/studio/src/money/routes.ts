import { useQuery } from "@tanstack/react-query";
import { createRoute } from "@tanstack/react-router";
import { Banknote } from "lucide-react";

import { readView } from "../listing/view.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import { alertsQuery } from "./data.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/payments",
  staticData: {
    menu: ({ site, t }) =>
      site.payments
        ? [
            {
              group: "daily",
              label: t("payments.title"),
              icon: Banknote,
              link: { to: "/payments" },
              useWaiting: () => useQuery(alertsQuery).data?.length ?? 0,
            },
          ]
        : [],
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

const gettingPaid = createRoute({
  getParentRoute: () => root,
  path: "getting-paid",
  component: lazyPage(() => import("./getting-paid-page.tsx"), "GettingPaidPage"),
});

export const moneyRoute = root.addChildren([list, memberships, gettingPaid, membership, one]);
