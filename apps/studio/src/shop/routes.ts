import { categoriesCollection, productsCollection } from "@repo/definition";
import { createRoute } from "@tanstack/react-router";
import { Boxes, PackageCheck, Tags, Shirt, TicketPercent } from "lucide-react";
import * as z from "zod/mini";

import { readView } from "../listing/view.ts";
import type { MenuItem } from "../shell/menu.tsx";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/shop",
  staticData: {
    isHere: ({ site }) => site.shop !== null,
    menu: ({ opens, names }) => {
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
        ...(opens("orders")
          ? [
              {
                part: "orders",
                page: "orders",
                label: names.orders,
                icon: PackageCheck,
                link: { to: "/shop/orders" },
                waits: { place: "orders" },
              } as const,
            ]
          : []),
        ...(opens("products")
          ? [
              content("products", productsCollection, Shirt),
              content("categories", categoriesCollection, Tags),
            ]
          : []),
        ...(opens("stock")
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
        ...(opens("codes")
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
  staticData: { isHere: ({ opens }) => opens("orders") },
});

const order = createRoute({
  getParentRoute: () => root,
  path: "orders/$id",
  component: lazyPage(() => import("./orders/order-page.tsx"), "OrderPage"),
  staticData: { isHere: ({ opens }) => opens("orders") },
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
  staticData: { isHere: ({ opens }) => opens("stock") },
});

const codes = createRoute({
  getParentRoute: () => root,
  path: "codes",
  validateSearch: readView,
  component: lazyPage(() => import("./prices/codes-page.tsx"), "CodesPage"),
  staticData: { isHere: ({ opens }) => opens("codes") },
});

export const shopRoute = root.addChildren([orders, order, sales, stock, codes]);
