import { createRoute } from "@tanstack/react-router";
import { Banknote } from "lucide-react";
import * as z from "zod/mini";

import { readAddress } from "../lists/address.ts";
import { readTimeAddress } from "../reports/times.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

const Asks = z.object({ asks: z.catch(z.optional(z.literal(true)), undefined) });
/** With `asks`, somebody writes a bill, so that they can begin it from anywhere. */
const readPaymentsAddress = (search: Parameters<typeof readAddress>[0] & z.input<typeof Asks>) => ({
  ...readAddress(search),
  ...Asks.parse(search),
});

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/payments",
  staticData: {
    isHere: ({ opens }) => opens("payments"),
    menu: ({ names }) => [
      {
        part: "payments",
        page: "payments",
        label: names.payments,
        icon: Banknote,
        link: { to: "/payments" },
        waits: { place: "payments" },
      },
    ],
    beginnings: ({ can, names }) =>
      can("payments.record")
        ? [
            {
              id: "payment",
              label: names.payment,
              icon: Banknote,
              link: () => ({ to: "/payments", search: { asks: true } }),
            },
          ]
        : [],
  },
});

const list = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: readPaymentsAddress,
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
  validateSearch: readAddress,
  component: lazyPage(() => import("./memberships-page.tsx"), "MembershipsPage"),
});

const membership = createRoute({
  getParentRoute: () => root,
  path: "memberships/$id",
  component: lazyPage(() => import("./membership-page.tsx"), "MembershipPage"),
});

const payouts = createRoute({
  getParentRoute: () => root,
  path: "payouts",
  validateSearch: readTimeAddress,
  component: lazyPage(() => import("./payouts-page.tsx"), "PayoutsPage"),
});

const payout = createRoute({
  getParentRoute: () => root,
  path: "payouts/$id",
  component: lazyPage(() => import("./payout-page.tsx"), "PayoutPage"),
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

export const moneyRoute = root.addChildren([
  list,
  memberships,
  membership,
  payouts,
  payout,
  invoices,
  invoice,
  one,
]);
