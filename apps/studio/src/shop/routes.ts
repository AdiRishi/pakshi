import { categoriesCollection, productsCollection } from "@repo/definition";
import { createRoute } from "@tanstack/react-router";
import { Boxes, PackageCheck, Tags, Shirt, Truck } from "lucide-react";
import * as z from "zod/mini";

import { readView } from "../listing/view.ts";
import type { MenuItem } from "../shell/menu.tsx";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import { useOrderCounts } from "./data.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/shop",
  staticData: {
    isHere: ({ site }) => site.shop !== null,
    menu: ({ areas, t }) => {
      const content = (collection: string, label: string, icon: MenuItem["icon"]): MenuItem => ({
        part: "products",
        label,
        icon,
        link: { to: "/content/$collection", params: { collection } },
      });
      return [
        ...(areas.includes("records")
          ? [
              {
                part: "orders",
                label: t("menu.orders"),
                icon: PackageCheck,
                link: { to: "/shop/orders" },
                useWaiting: () => useOrderCounts()?.paid ?? 0,
              } as const,
            ]
          : []),
        ...(areas.includes("content")
          ? [
              content(productsCollection, t("menu.products"), Shirt),
              content(categoriesCollection, t("menu.categories"), Tags),
              {
                part: "products",
                label: t("menu.stock"),
                icon: Boxes,
                link: { to: "/shop/stock" },
              } as const,
            ]
          : []),
        ...(areas.includes("money")
          ? [
              {
                part: "products",
                label: t("menu.deliveries"),
                icon: Truck,
                link: { to: "/shop/deliveries" },
                covers: ["/shop/codes"],
              } as const,
            ]
          : []),
      ];
    },
  },
});

const orders = createRoute({
  getParentRoute: () => root,
  path: "orders",
  validateSearch: readView,
  component: lazyPage(() => import("./orders/list-page.tsx"), "OrdersPage"),
  staticData: { isHere: ({ areas }) => areas.includes("records") },
});

const order = createRoute({
  getParentRoute: () => root,
  path: "orders/$id",
  component: lazyPage(() => import("./orders/order-page.tsx"), "OrderPage"),
  staticData: { isHere: ({ areas }) => areas.includes("records") },
});

const sales = createRoute({
  getParentRoute: () => root,
  path: "sales",
  validateSearch: z.object({ time: z.catch(z.optional(z.string()), undefined) }),
  component: lazyPage(() => import("./sales/sales-page.tsx"), "SalesPage"),
  staticData: { isHere: ({ areas }) => areas.includes("records") },
});

const stock = createRoute({
  getParentRoute: () => root,
  path: "stock",
  validateSearch: readView,
  component: lazyPage(() => import("./stock/stock-page.tsx"), "StockPage"),
  staticData: { isHere: ({ areas }) => areas.includes("content") },
});

const deliveries = createRoute({
  getParentRoute: () => root,
  path: "deliveries",
  component: lazyPage(() => import("./prices/deliveries-page.tsx"), "DeliveriesPage"),
  staticData: { isHere: ({ areas }) => areas.includes("money") },
});

const codes = createRoute({
  getParentRoute: () => root,
  path: "codes",
  validateSearch: readView,
  component: lazyPage(() => import("./prices/codes-page.tsx"), "CodesPage"),
  staticData: { isHere: ({ areas }) => areas.includes("money") },
});

export const shopRoute = root.addChildren([orders, order, sales, stock, deliveries, codes]);
