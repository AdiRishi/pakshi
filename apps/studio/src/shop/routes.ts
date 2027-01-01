import { categoriesCollection, productsCollection } from "@repo/definition";
import { createRoute } from "@tanstack/react-router";
import {
  BadgePercent,
  Boxes,
  ChartNoAxesColumn,
  PackageCheck,
  Plus,
  Tags,
  Shirt,
  TicketPercent,
} from "lucide-react";
import * as z from "zod/mini";

import { readAddress } from "../lists/address.ts";
import { readTimeAddress } from "../reports/times.ts";
import type { MenuItem, PageContext } from "../shell/menu.tsx";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import { words as salesWords } from "./sales/words.ts";

const salesFilters = z.object({
  currency: z.catch(z.optional(z.string().check(z.regex(/^[A-Z]{3}$/u))), undefined),
  customer: z.catch(z.optional(z.string()), undefined),
  order: z.catch(z.optional(z.string()), undefined),
  period: z.catch(z.optional(z.iso.date()), undefined),
});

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
        ...(opens("priceLists")
          ? [
              {
                part: "products",
                page: "priceLists",
                label: names.priceLists,
                icon: BadgePercent,
                link: { to: "/shop/price-lists" },
              } as const,
            ]
          : []),
        ...(opens("promotions")
          ? [
              {
                part: "products",
                page: "promotions",
                label: names.promotions,
                icon: TicketPercent,
                link: { to: "/shop/promotions" },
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

const pricedOrder = {
  isHere: ({ can }: PageContext) => can("orders.edit") && can("payments.read"),
};

const drafts = createRoute({
  getParentRoute: () => ordersRoot,
  path: "drafts",
  staticData: pricedOrder,
});

const newDraft = createRoute({
  getParentRoute: () => drafts,
  path: "new",
  component: lazyPage(() => import("./drafts/editor.tsx"), "NewDraft"),
});

const savedDraft = createRoute({
  getParentRoute: () => drafts,
  path: "$id",
  component: lazyPage(() => import("./drafts/draft-page.tsx"), "DraftPage"),
});

const editDraft = createRoute({
  getParentRoute: () => drafts,
  path: "$id/edit",
  component: lazyPage(() => import("./drafts/editor.tsx"), "EditDraft"),
});

const reviewDraft = createRoute({
  getParentRoute: () => drafts,
  path: "$id/review",
  component: lazyPage(() => import("./drafts/draft-page.tsx"), "ReviewDraft"),
});

const order = createRoute({
  getParentRoute: () => ordersRoot,
  path: "$order",
  component: lazyPage(() => import("./orders/order-page.tsx"), "OrderPage"),
});

const revision = createRoute({
  getParentRoute: () => ordersRoot,
  path: "$order/edit",
  staticData: pricedOrder,
  component: lazyPage(() => import("./orders/revision-page.tsx"), "RevisionPage"),
});

const reviewRevision = createRoute({
  getParentRoute: () => ordersRoot,
  path: "$order/edit/review",
  staticData: pricedOrder,
  validateSearch: z.object({ line: z.string(), variant: z.string() }),
  component: lazyPage(() => import("./orders/revision-page.tsx"), "RevisionReview"),
});

const returns = createRoute({
  getParentRoute: () => ordersRoot,
  path: "$order/returns",
  validateSearch: z.object({
    step: z.optional(
      z.enum(["buyer", "carrier", "lost", "replace", "refund", "exchange", "goodwill"]),
    ),
    parcel: z.optional(z.number()),
    inspection: z.optional(z.string()),
    request: z.optional(z.string()),
  }),
  component: lazyPage(() => import("./orders/returns/page.tsx"), "ReturnsPage"),
});

const sales = createRoute({
  getParentRoute: () => root,
  path: "sales",
  validateSearch: (
    search: Parameters<typeof readTimeAddress>[0] & z.input<typeof salesFilters>,
  ) => ({
    ...readTimeAddress(search),
    ...salesFilters.parse(search),
  }),
  component: lazyPage(() => import("./sales/sales-page.tsx"), "SalesPage"),
  staticData: {
    isHere: ({ can }) => can("payments.read"),
    menu: ({ opens, language }) =>
      opens("orders")
        ? []
        : [
            {
              part: "reports",
              label: salesWords[language].title,
              icon: ChartNoAxesColumn,
              link: { to: "/shop/sales" },
            },
          ],
  },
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

const priceLists = createRoute({
  getParentRoute: () => root,
  path: "price-lists",
  staticData: {
    isHere: ({ opens }) => opens("priceLists"),
    beginnings: ({ names }) => [
      {
        id: "price_list",
        label: names.priceList,
        icon: Plus,
        link: () => ({ to: "/shop/price-lists/new" }),
      },
    ],
  },
});

const allPriceLists = createRoute({
  getParentRoute: () => priceLists,
  path: "/",
  validateSearch: readAddress,
  component: lazyPage(() => import("./pricing/lists-page.tsx"), "PriceListsPage"),
});

const newPriceList = createRoute({
  getParentRoute: () => priceLists,
  path: "new",
  component: lazyPage(() => import("./pricing/list-page.tsx"), "NewPriceList"),
});

const onePriceList = createRoute({
  getParentRoute: () => priceLists,
  path: "$id",
  component: lazyPage(() => import("./pricing/list-page.tsx"), "PriceListPage"),
});

const promotions = createRoute({
  getParentRoute: () => root,
  path: "promotions",
  staticData: {
    isHere: ({ opens }) => opens("promotions"),
    beginnings: ({ names }) => [
      {
        id: "promotion",
        label: names.promotion,
        icon: Plus,
        link: () => ({ to: "/shop/promotions/new" }),
      },
    ],
  },
});

const allPromotions = createRoute({
  getParentRoute: () => promotions,
  path: "/",
  validateSearch: readAddress,
  component: lazyPage(() => import("./pricing/promotions-page.tsx"), "PromotionsPage"),
});

const newPromotion = createRoute({
  getParentRoute: () => promotions,
  path: "new",
  // The promotion that goes on under another code.
  validateSearch: z.object({ from: z.catch(z.optional(z.string()), undefined) }),
  component: lazyPage(() => import("./pricing/promotion-page.tsx"), "NewPromotion"),
});

const onePromotion = createRoute({
  getParentRoute: () => promotions,
  path: "$id",
  component: lazyPage(() => import("./pricing/promotion-page.tsx"), "PromotionPage"),
});

export const shopRoute = root.addChildren([
  sales,
  priceLists.addChildren([allPriceLists, newPriceList, onePriceList]),
  promotions.addChildren([allPromotions, newPromotion, onePromotion]),
]);
export const ordersRoute = ordersRoot.addChildren([
  orders,
  send,
  drafts.addChildren([newDraft, savedDraft, editDraft, reviewDraft]),
  order,
  revision,
  reviewRevision,
  returns,
]);
export const stockRoute = stockRoot.addChildren([
  stock,
  count,
  transfers,
  newTransfer,
  transfer,
  stockItem,
]);
