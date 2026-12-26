import { categoriesCollection, productsCollection } from "@repo/definition";
import { createRoute } from "@tanstack/react-router";
import { Boxes, PackageCheck, Tags, Shirt, TicketPercent } from "lucide-react";
import * as z from "zod/mini";

import { readView } from "../listing/view.ts";
import type { MenuItem } from "../shell/menu.tsx";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import { useWaiting } from "../shell/waiting.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/shop",
  staticData: {
    isHere: ({ site }) => site.shop !== null,
    menu: ({ can, names }) => {
      const content = (
        page: "products" | "categories",
        collection: string,
        icon: MenuItem["icon"],
      ): MenuItem => ({
        part: "products",
        page,
        label: names[page],
        icon,
        link: { to: "/content/$collection", params: { collection } },
      });
      return [
        ...(can("orders.read")
          ? [
              {
                part: "orders",
                page: "orders",
                label: names.orders,
                icon: PackageCheck,
                link: { to: "/shop/orders" },
                useWaiting: () => useWaiting("orders") ?? 0,
              } as const,
            ]
          : []),
        ...(can("products.read")
          ? [
              content("products", productsCollection, Shirt),
              content("categories", categoriesCollection, Tags),
            ]
          : []),
        ...(can("stock.edit")
          ? [
              {
                part: "products",
                page: "stock",
                label: names.stock,
                icon: Boxes,
                link: { to: "/shop/stock" },
              } as const,
            ]
          : []),
        ...(can("prices.edit")
          ? [
              {
                part: "products",
                page: "codes",
                label: names.codes,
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
  staticData: { isHere: ({ can }) => can("payments.read") },
});

const stock = createRoute({
  getParentRoute: () => root,
  path: "stock",
  validateSearch: readView,
  component: lazyPage(() => import("./stock/stock-page.tsx"), "StockPage"),
  staticData: { isHere: ({ can }) => can("stock.edit") },
});

const codes = createRoute({
  getParentRoute: () => root,
  path: "codes",
  validateSearch: readView,
  component: lazyPage(() => import("./prices/codes-page.tsx"), "CodesPage"),
  staticData: { isHere: ({ can }) => can("prices.edit") },
});

export const shopRoute = root.addChildren([orders, order, sales, stock, codes]);
