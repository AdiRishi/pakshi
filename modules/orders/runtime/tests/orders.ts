import { Orders, type OrderRefund, type PaidOrder } from "@pakshi/order-service";
import { Payments, QuoteSource, type QuoteRestock } from "@pakshi/payment-service";
import { defineModule, operation, type Invocation, type Json } from "@pakshi/runtime";
import { auth, openModules, shared } from "@repo/module-fixture";
import type {
  Order,
  OrderByCheckout,
  OrderChange,
  OrderLink,
  OrderList,
  OrderLookup,
  OrderPage,
  OrderQuery,
  OrderUpdate,
  StaffOrder,
} from "@repo/orders-contract";
import { env } from "cloudflare:workers";
import { Effect, Layer, Option, Schema } from "effect";

import orders from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      RESTORED: D1Database;
      FILES: R2Bucket;
      LIMITER: RateLimit;
    }
  }
}

const plain = { discount: 0, discountLabel: null, promotion: 0, rateBps: 0, tax: 0 };

export const map: PaidOrder = {
  buyer: "user:harry",
  checkoutId: "checkout-1",
  paymentId: "pay-1",
  amount: 800,
  currency: "GBP",
  terms: {
    reference: "printed-map",
    lines: [
      {
        ...plain,
        variantId: "map",
        kind: "physical",
        title: "Printed map",
        unitPrice: 800,
        quantity: 1,
        rateBps: 1429,
        tax: 100,
        total: 800,
      },
    ],
    delivery: { kind: "collection", label: "Clock tower" },
    subtotal: 800,
    discount: 0,
    shipping: 0,
    shippingTax: 0,
    tax: 100,
    taxMode: "inclusive",
    giftCard: 0,
    stockedBy: null,
  },
};

export const parcel: PaidOrder = {
  buyer: "user:robin",
  checkoutId: "checkout-2",
  paymentId: "pay-2",
  amount: 2850,
  currency: "GBP",
  terms: {
    reference: "quote-7",
    lines: [
      {
        ...plain,
        variantId: "audio",
        kind: "access",
        title: "Harbour Loop",
        quantity: 1,
        unitPrice: 800,
        tax: 80,
        total: 880,
      },
      {
        ...plain,
        variantId: "map",
        kind: "physical",
        title: "Printed map",
        quantity: 2,
        unitPrice: 800,
        discount: 200,
        discountLabel: "Pair",
        promotion: 1,
        tax: 140,
        total: 1539,
      },
      {
        ...plain,
        variantId: "guide",
        kind: "physical",
        title: "Guidebook",
        quantity: 1,
        unitPrice: 400,
        total: 400,
      },
    ],
    delivery: {
      kind: "shipping",
      label: "First class",
      address: {
        name: "Robin Cooper",
        line1: "4 River St",
        city: "London",
        postalCode: "E1 1AB",
        country: "GB",
      },
    },
    subtotal: 2800,
    discount: 201,
    shipping: 301,
    shippingTax: 30,
    tax: 250,
    taxMode: "exclusive",
    giftCard: 300,
    stockedBy: "commerce",
  },
};

const none = Schema.Struct({});

type Handover = (orders: Orders["Service"]) => Effect.Effect<void, Error, Invocation>;

/** Hands over sales as Payments does, and knows nothing about their refunds. */
function openPayments() {
  const waiting = new Map<string, Handover>();
  const module = defineModule({
    name: "payments",
    options: none,
    provides: [Payments],
    layer: () =>
      Layer.succeed(Payments, {
        sales: () => Effect.succeed(new Map()),
        stocked: Effect.die("No stock is added here."),
      }),
    make: Effect.fnUntraced(function* () {
      const service = Option.getOrThrow(yield* Effect.serviceOption(Orders));
      return {
        site: {
          handover: operation(Schema.String, Schema.Null, (id) =>
            Effect.as(waiting.get(id)?.(service) ?? Effect.void, null),
          ),
        },
      };
    }),
  });
  /** Keeps the call until the Runtime runs it, so a test can send amounts that make no sense. */
  const later = (handover: Handover) => {
    const id = crypto.randomUUID();
    waiting.set(id, handover);
    return id;
  };
  return { module, later };
}

/** The shop that counts the goods in `parcel`. It takes each return once, by its key. */
export class Stock {
  readonly taken = new Map<string, QuoteRestock>();
  /** Takes the goods and then fails, as a lost reply does. */
  loseReply = false;
  /** Fails for these reasons and takes nothing. */
  readonly refuses = new Set<QuoteRestock["reason"]>();
  /** Refuses only the next return. */
  failOnce = false;
  readonly restored = () => [...this.taken.values()];
  /** Every request, with the ones it refused or had taken before. */
  asked = 0;

  readonly module = defineModule({
    name: "commerce",
    options: none,
    provides: [QuoteSource("commerce")],
    layer: () =>
      Layer.succeed(QuoteSource("commerce"), {
        review: () => Effect.succeed(null),
        accept: () => Effect.die("Nothing is sold here."),
        settle: () => Effect.succeed(null),
        release: () => Effect.succeed([]),
        refundGift: () => Effect.void,
        restock: (request) =>
          Effect.suspend(() => {
            this.asked += 1;
            const refused = this.failOnce || this.refuses.has(request.reason);
            this.failOnce = false;
            if (refused) return Effect.fail(new Error("Unknown item."));
            this.taken.set(request.idempotencyKey, request);
            return this.loseReply ? Effect.fail(new Error("Reply lost.")) : Effect.void;
          }),
      }),
    make: () => Effect.succeed({}),
  });
}

interface Options {
  /** Null while the site has switched the shop off. */
  readonly stock?: Stock | null;
  readonly db?: D1Database;
  readonly browser?: ReturnType<typeof shared>;
}

/** Opens a release of a site that sells goods, as the buyer, staff and Payments see it. */
export const open = Effect.fnUntraced(function* ({
  stock = null,
  db = env.DB,
  browser = shared(),
}: Options = {}) {
  const payments = openPayments();
  const site = yield* openModules(
    { db, files: env.FILES, limiter: env.LIMITER },
    {
      modules: [
        auth,
        payments.module,
        { module: orders, options: { path: "/my-order" } },
        ...(stock ? [stock.module] : []),
      ],
    },
    browser,
  );
  const json = (value: OrderChange | OrderList): Json => JSON.parse(JSON.stringify(value));
  const pass = () => site.runSchedule("orders", "return-waiting-goods");
  const handOver = (handover: Handover) =>
    site.call<null>("payments", "handover", "guest:desk", payments.later(handover));
  const staff = {
    list: (query: OrderList = {}) => site.staff<OrderPage>("orders", "list", json(query)),
    get: ({ orderId }: OrderLookup) => site.staff<StaffOrder | null>("orders", "get", { orderId }),
    update: (change: OrderChange) => site.staff<OrderUpdate>("orders", "update", json(change)),
    restock: ({ orderId }: OrderLookup) =>
      site.staff<{ started: boolean }>("orders", "restock", { orderId }),
    /** The link as the buyer's browser reads it. */
    issueLink: Effect.fnUntraced(function* ({ orderId }: OrderLookup) {
      const link = yield* site.staff<OrderLink | null>("orders", "issueLink", { orderId });
      if (!link) return null;
      const page = new URL(link.url);
      const { order, token } = Object.fromEntries(new URLSearchParams(page.hash.slice(1)));
      return {
        page: page.origin + page.pathname + page.search,
        orderId: order ?? "",
        token: token ?? "",
        expiresAt: link.expiresAt,
      };
    }),
  };
  return {
    fulfil: Effect.fnUntraced(function* (receipt: PaidOrder) {
      yield* handOver((service) => service.fulfil(receipt));
      const [order] = (yield* staff.list({ q: receipt.checkoutId })).items;
      if (!order) throw new Error("Missing order");
      return order.orderId;
    }),
    refund: (item: OrderRefund) => handOver((service) => service.refund(item)),
    /** Without a buyer, a stranger with a guest credential of their own asks. */
    get: ({ orderId, token }: OrderQuery, buyer: string | null) =>
      site.call<Order | null>("orders", "get", buyer ?? "guest:stranger", {
        orderId,
        ...(token !== undefined && { token }),
      }),
    byCheckout: ({ checkoutId }: OrderByCheckout, buyer: string | null) =>
      site.call<Order | null>("orders", "byCheckout", buyer ?? "guest:stranger", { checkoutId }),
    ask: (operationName: string, buyer: string, input: Json) =>
      site.call<Order | null>("orders", operationName, buyer, input),
    staff,
    work: site.work,
    /** The hourly pass, without the work it starts. */
    pass,
    resume: () => Effect.andThen(pass(), site.work()),
    /** The queue gives up on every job that is still failing. */
    giveUp: Effect.fnUntraced(function* () {
      for (const body of browser.queue.splice(0))
        yield* site.deliver(body, { attempts: 11, dead: true });
    }),
  };
});
type Shop = Effect.Success<ReturnType<typeof open>>;

export const place = Effect.fnUntraced(function* (shop: Shop, receipt: PaidOrder) {
  const orderId = yield* shop.fulfil(receipt);
  const order = yield* shop.staff.get({ orderId });
  if (!order) throw new Error("Missing paid order");
  return order;
});

export function edit({ orderId, revision }: StaffOrder) {
  return { orderId, revision };
}

/** Makes a change that has to work, and lets the queue finish what follows it. */
export const update = Effect.fnUntraced(function* (shop: Shop, change: OrderChange) {
  const result = yield* shop.staff.update(change);
  if (result.status !== "updated") throw new Error(result.status);
  yield* shop.work();
  return result.order;
});
