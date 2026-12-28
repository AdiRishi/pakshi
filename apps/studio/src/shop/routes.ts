import { categoriesCollection, productsCollection } from "@repo/definition";
import { createRoute } from "@tanstack/react-router";
import { Boxes, PackageCheck, Tags, Shirt, TicketPercent } from "lucide-react";
import * as z from "zod/mini";

import { readView } from "../listing/view.ts";
import { readAddress } from "../lists/address.ts";
import { readTimeAddress } from "../reports/times.ts";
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
                link: { to: "/orders" },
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
                part: "stock",
                page: "stock",
                label: names.stock,
                icon: Boxes,
                link: { to: "/inventory" },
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

const ordersRoot = createRoute({
  getParentRoute: () => shellRoute,
  path: "/orders",
  staticData: { isHere: ({ opens }) => opens("orders") },
});

const orders = createRoute({
  getParentRoute: () => ordersRoot,
  path: "/",
  validateSearch: readAddress,
  component: lazyPage(() => import("./orders/list-page.tsx"), "OrdersPage"),
});

const send = createRoute({
  getParentRoute: () => ordersRoot,
  path: "send",
  component: lazyPage(() => import("./orders/send-page.tsx"), "SendPage"),
  staticData: { isHere: ({ can }) => can("orders.fulfil") },
});

const order = createRoute({
  getParentRoute: () => ordersRoot,
  path: "$order",
  component: lazyPage(() => import("./orders/order-page.tsx"), "OrderPage"),
});

const sales = createRoute({
  getParentRoute: () => root,
  path: "sales",
  validateSearch: readTimeAddress,
  component: lazyPage(() => import("./sales/sales-page.tsx"), "SalesPage"),
  staticData: { isHere: ({ can }) => can("payments.read") },
});

const stockRoot = createRoute({
  getParentRoute: () => shellRoute,
  path: "/inventory",
  staticData: { isHere: ({ opens }) => opens("stock") },
});

const stock = createRoute({
  getParentRoute: () => stockRoot,
  path: "/",
  validateSearch: readAddress,
  component: lazyPage(() => import("./stock/inventory-page.tsx"), "InventoryPage"),
});

const Ids = z.catch(z.optional(z.array(z.string())), undefined);
const Id = z.catch(z.optional(z.string()), undefined);

const count = createRoute({
  getParentRoute: () => stockRoot,
  path: "count",
  /** Where somebody counts, and only these items if they chose some. */
  validateSearch: z.object({ at: Id, items: Ids }),
  component: lazyPage(() => import("./stock/count-page.tsx"), "CountPage"),
});

const transfers = createRoute({
  getParentRoute: () => stockRoot,
  path: "transfers",
  validateSearch: readAddress,
  component: lazyPage(() => import("./stock/transfers-page.tsx"), "TransfersPage"),
});

const newTransfer = createRoute({
  getParentRoute: () => stockRoot,
  path: "transfers/new",
  validateSearch: z.object({ from: Id, items: Ids }),
  component: lazyPage(() => import("./stock/new-transfer.tsx"), "NewTransfer"),
});

const transfer = createRoute({
  getParentRoute: () => stockRoot,
  path: "transfers/$id",
  component: lazyPage(() => import("./stock/transfer-page.tsx"), "TransferPage"),
});

const stockItem = createRoute({
  getParentRoute: () => stockRoot,
  path: "$item",
  /** A product that can't be bought leads here, and Back goes to the products as they were. */
  validateSearch: z.object({ from: z.catch(z.optional(z.literal("products")), undefined) }),
  component: lazyPage(() => import("./stock/item-page.tsx"), "ItemPage"),
});

const codes = createRoute({
  getParentRoute: () => root,
  path: "codes",
  validateSearch: readView,
  component: lazyPage(() => import("./prices/codes-page.tsx"), "CodesPage"),
  staticData: { isHere: ({ opens }) => opens("codes") },
});

export const shopRoute = root.addChildren([sales, codes]);
export const ordersRoute = ordersRoot.addChildren([orders, send, order]);
export const stockRoute = stockRoot.addChildren([
  stock,
  count,
  transfers,
  newTransfer,
  transfer,
  stockItem,
]);
