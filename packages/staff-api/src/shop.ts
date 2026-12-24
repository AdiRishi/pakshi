import type { makeCommerce } from "@pakshi/commerce-runtime";
import type { makeOrders } from "@pakshi/orders-runtime";
import { PaymentList, type makePayments, type RefundInput } from "@pakshi/payments-runtime";
import { Attempt } from "@repo/checkout";
import * as Commerce from "@repo/commerce-contract";
import * as Orders from "@repo/orders-contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export interface ShopServices {
  readonly commerce?: Pick<ReturnType<typeof makeCommerce>, "staff"> | undefined;
  readonly orders?: Pick<ReturnType<typeof makeOrders>, "staff"> | undefined;
  readonly payments?:
    | Pick<ReturnType<typeof makePayments>, "refund" | "reconcile" | "staff">
    | undefined;
  /** Absolute customer order page on the site's trusted origin. */
  readonly orderUrl?: string | undefined;
}

const refund = Schema.Struct({
  checkoutId: Attempt.fields.checkoutId,
  idempotencyKey: Attempt.fields.idempotencyKey,
  amount: Schema.Natural,
}) satisfies Schema.Codec<RefundInput>;

const notFound = () => new Response("Not found", { status: 404 });

function orderPage(orderUrl: string | undefined) {
  if (!orderUrl) return null;
  const page = URL.parse(orderUrl);
  if (!page || (page.protocol !== "https:" && page.protocol !== "http:")) return null;
  return page.username || page.password || page.search || page.hash ? null : page;
}

export const routeShop = Effect.fnUntraced(function* (
  request: Request,
  { commerce, orders, payments, orderUrl }: ShopServices,
) {
  const { pathname, search } = new URL(request.url);
  if (search) return new Response("Invalid request", { status: 400 });
  if (request.method === "GET" && pathname === "/commerce" && commerce) {
    return Response.json(yield* commerce.staff.overview());
  }
  if (request.method !== "POST") return notFound();

  const post = Effect.fnUntraced(function* <A, B, E>(
    schema: Schema.Codec<A>,
    run: (input: A) => Effect.Effect<B, E>,
  ) {
    const decode = Schema.decodeEffect(Schema.fromJsonString(schema), {
      onExcessProperty: "error",
    });
    const input = yield* decode(yield* Effect.promise(() => request.text()));
    return Response.json(yield* run(input));
  });

  if (commerce) {
    const { staff } = commerce;
    switch (pathname) {
      case "/commerce/save-product":
        return yield* post(Commerce.SaveProduct, staff.saveProduct);
      case "/commerce/save-variant":
        return yield* post(Commerce.SaveVariant, staff.saveVariant);
      case "/commerce/save-price":
        return yield* post(Commerce.SavePrice, staff.savePrice);
      case "/commerce/save-tax":
        return yield* post(Commerce.SaveTax, staff.saveTax);
      case "/commerce/save-shipping":
        return yield* post(Commerce.SaveShipping, staff.saveShipping);
      case "/commerce/save-discount":
        return yield* post(Commerce.SaveDiscount, staff.saveDiscount);
      case "/commerce/adjust-stock":
        return yield* post(Commerce.AdjustStock, staff.adjustStock);
      case "/commerce/issue-gift-card":
        return yield* post(Commerce.IssueGiftCard, staff.issueGiftCard);
      case "/commerce/adjust-gift-card":
        return yield* post(Commerce.AdjustGiftCard, staff.adjustGiftCard);
      case "/commerce/stock-changes":
        return yield* post(Commerce.StockQuery, staff.stockChanges);
      case "/commerce/gift-changes":
        return yield* post(Commerce.GiftQuery, staff.giftChanges);
    }
  }
  if (orders) {
    const { staff } = orders;
    const page = orderPage(orderUrl);
    const detail = Effect.fnUntraced(function* (order: Orders.StaffOrder) {
      const payment = payments && (yield* payments.staff.get({ checkoutId: order.checkoutId }));
      return {
        ...order,
        linkAvailable: page !== null,
        giftReturned: payment?.giftReturned ?? 0,
        balance: payment?.balance ?? null,
      };
    });
    const list = Effect.fnUntraced(function* (input: Orders.OrderList) {
      const { items, nextCursor } = yield* staff.list(input);
      const balances =
        payments && items.length > 0
          ? yield* payments.staff.balances(items.map((item) => item.checkoutId))
          : null;
      return {
        nextCursor,
        items: items.map((item) => ({
          ...item,
          balance: balances?.get(item.checkoutId) ?? null,
        })),
      };
    });
    const get = Effect.fnUntraced(function* (input: Orders.OrderLookup) {
      const order = yield* staff.get(input);
      return order && (yield* detail(order));
    });
    const update = Effect.fnUntraced(function* (input: Orders.OrderChange) {
      const result = yield* staff.update(input);
      return result.status === "updated"
        ? { ...result, order: yield* detail(result.order) }
        : result;
    });
    switch (pathname) {
      case "/orders/list":
        return yield* post(Orders.OrderList, list);
      case "/orders/get":
        return yield* post(Orders.OrderLookup, get);
      case "/orders/update":
        return yield* post(Orders.OrderChange, update);
      case "/orders/issue-link":
        if (!page) return notFound();
        return yield* post(Orders.OrderLookup, (input) =>
          Effect.map(staff.issueLink(input), (link) => {
            if (!link) return null;
            const { orderId, token, expiresAt } = link;
            page.hash = new URLSearchParams({ order: orderId, token }).toString();
            return { orderId, url: page.href, expiresAt };
          }),
        );
    }
  }
  if (payments) {
    switch (pathname) {
      case "/payments/list":
        return yield* post(PaymentList, payments.staff.list);
      case "/payments/get":
        return yield* post(Orders.OrderByCheckout, payments.staff.get);
      case "/payments/reconcile":
        return yield* post(Orders.OrderByCheckout, payments.reconcile);
      case "/payments/refund":
        return yield* post(
          refund,
          Effect.fnUntraced(function* (input) {
            const problem = yield* payments.staff.reviewRefund(input);
            return problem ? { status: problem } : yield* payments.refund(input);
          }),
        );
    }
  }
  return notFound();
});
