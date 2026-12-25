import { categoriesCollection, productsCollection } from "@repo/definition";
import { createRoute } from "@tanstack/react-router";
import { Boxes, PackageCheck, Tags, Shirt, TicketPercent } from "lucide-react";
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
    menu: ({ can, t }) => {
      const content = (collection: string, label: string, icon: MenuItem["icon"]): MenuItem => ({
        part: "products",
        label,
        icon,
        link: { to: "/content/$collection", params: { collection } },
      });
      return [
        ...(can("orders.read")
          ? [
              {
                part: "orders",
                label: t("menu.orders"),
                icon: PackageCheck,
                link: { to: "/shop/orders" },
                // The number is for whoever can do something about it.
                ...(can("orders.fulfil") && { useWaiting: () => useOrderCounts()?.paid ?? 0 }),
              } as const,
            ]
          : []),
        ...(can("products.read")
          ? [
              content(productsCollection, t("menu.products"), Shirt),
              content(categoriesCollection, t("menu.categories"), Tags),
            ]
          : []),
        // The page lists products, and asks for the stock of each.
        ...(can("products.read") && can("stock.edit")
          ? [
              {
                part: "products",
                label: t("menu.stock"),
                icon: Boxes,
                link: { to: "/shop/stock" },
              } as const,
            ]
          : []),
        ...(can("prices.edit")
          ? [
              {
                part: "products",
                label: t("menu.codes"),
                icon: TicketPercent,
                link: { to: "/shop/codes" },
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
  staticData: { isHere: ({ can }) => can("orders.read") },
});

const order = createRoute({
  getParentRoute: () => root,
  path: "orders/$id",
  component: lazyPage(() => import("./orders/order-page.tsx"), "OrderPage"),
  staticData: { isHere: ({ can }) => can("orders.read") },
});

const sales = createRoute({
  getParentRoute: () => root,
  path: "sales",
  validateSearch: z.object({ time: z.catch(z.optional(z.string()), undefined) }),
  component: lazyPage(() => import("./sales/sales-page.tsx"), "SalesPage"),
  staticData: { isHere: ({ can }) => can("orders.read") && can("payments.read") },
});

const stock = createRoute({
  getParentRoute: () => root,
  path: "stock",
  validateSearch: readView,
  component: lazyPage(() => import("./stock/stock-page.tsx"), "StockPage"),
  staticData: { isHere: ({ can }) => can("products.read") && can("stock.edit") },
});

const codes = createRoute({
  getParentRoute: () => root,
  path: "codes",
  validateSearch: readView,
  component: lazyPage(() => import("./prices/codes-page.tsx"), "CodesPage"),
  staticData: { isHere: ({ can }) => can("prices.edit") },
});

export const shopRoute = root.addChildren([orders, order, sales, stock, codes]);
