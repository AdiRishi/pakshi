import { categoriesCollection, productsCollection } from "@repo/definition";
import { createRoute } from "@tanstack/react-router";
import { Boxes, PackageCheck, Tags, Shirt, Truck } from "lucide-react";
import * as z from "zod/mini";

import { readView } from "../listing/view.ts";
import type { MenuItem } from "../shell/menu.ts";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import { useOrderCounts } from "./data.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/shop",
  staticData: {
    menu: ({ site, areas, t }) => {
      if (!site.shop) return [];
      const content = (collection: string, label: string, icon: MenuItem["icon"]): MenuItem => ({
        group: "shop",
        label,
        icon,
        link: { to: "/content/$collection", params: { collection } },
      });
      return [
        ...(areas.includes("records")
          ? [
              {
                group: "shop",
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
                group: "shop",
                label: t("menu.stock"),
                icon: Boxes,
                link: { to: "/shop/stock" },
              } as const,
            ]
          : []),
        ...(areas.includes("money")
          ? [
              {
                group: "shop",
                label: t("menu.deliveries"),
                icon: Truck,
                link: { to: "/shop/deliveries" },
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
});

const order = createRoute({
  getParentRoute: () => root,
  path: "orders/$id",
  component: lazyPage(() => import("./orders/order-page.tsx"), "OrderPage"),
});

const sales = createRoute({
  getParentRoute: () => root,
  path: "sales",
  validateSearch: z.object({ time: z.catch(z.optional(z.string()), undefined) }),
  component: lazyPage(() => import("./sales/sales-page.tsx"), "SalesPage"),
});

const stock = createRoute({
  getParentRoute: () => root,
  path: "stock",
  validateSearch: readView,
  component: lazyPage(() => import("./stock/stock-page.tsx"), "StockPage"),
});

const deliveries = createRoute({
  getParentRoute: () => root,
  path: "deliveries",
  component: lazyPage(() => import("./prices/deliveries-page.tsx"), "DeliveriesPage"),
});

const codes = createRoute({
  getParentRoute: () => root,
  path: "codes",
  validateSearch: readView,
  component: lazyPage(() => import("./prices/codes-page.tsx"), "CodesPage"),
});

export const shopRoute = root.addChildren([orders, order, sales, stock, deliveries, codes]);
