import { Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { cartOfOrder } from "./cart/owner.ts";
import { askForMoney } from "./checkout/pay.ts";
import { deliveryOf, quoteFor } from "./checkout/quote.ts";
import { findOrders } from "./orders/rows.ts";
import { marketOfCart } from "./prices/markets.ts";

const missing = (message: string) => new Refusal({ code: "not_found", message });

/**
 * Does on the page for the address and the delivery what a buyer does, for `pakshi/testing`. It
 * takes the cheapest delivery to the first country, and answers with the address of the payment
 * page. `null` if the address isn't one of a checkout.
 */
export const checkOutAsBuyer = Effect.fnUntraced(function* (address: string) {
  const { pathname, searchParams } = new URL(address);
  const inPath = pathname.startsWith("/pakshi/checkout/") ? pathname.split("/")[3] : undefined;
  const secret = searchParams.get("checkout") ?? inPath;
  if (secret === undefined) return null;
  const { sql } = yield* Database;
  const [order] = yield* findOrders(sql`secret = ${secret} AND status = 'draft'`);
  if (!order) return yield* missing(`There is no open order at ${address}.`);
  const cart = yield* cartOfOrder(order.id);
  const [country = ""] = (yield* marketOfCart(cart?.owner ?? null)).countries;
  const place = {
    line1: "1 Mill Street",
    line2: "",
    city: "Leeds",
    region: "",
    postcode: "LS1 1AA",
    country,
  };
  const quote = yield* quoteFor(cart?.owner ?? "", order, place);
  const delivery = deliveryOf(quote, "");
  if (!quote.things.length) return yield* missing("Everything in the cart is sold out.");
  if (!delivery)
    return yield* missing(
      `Nothing delivers to ${country}, so nobody can check out. Use test.shop.addDelivery first.`,
    );
  const payment = yield* askForMoney(order, quote, {
    email: order.email ?? "buyer@home.example",
    name: order.name ?? "Asha Verma",
    phone: null,
    recipient: order.recipient,
    billing: order.draft_billing,
    address: delivery.collects ? null : place,
    delivery,
    payBy: "online",
  });
  return payment && payment.url;
});
