import { createHmac } from "node:crypto";

import type { PretendCompany } from "@repo/payments/provider-cases";
import { now } from "@repo/payments/provider-cases";
import * as Schema from "effect/Schema";

export const keyId = "rzp_test_right";
export const keySecret = "right-secret";
export const webhookSecret = "a password that somebody made up";

const Body = Schema.Record(Schema.String, Schema.Json);
type Body = typeof Body.Type;
const decodeBody = Schema.decodeUnknownSync(Schema.fromJsonString(Body));

interface Payment {
  readonly id: string;
  readonly order_id: string;
  readonly amount: number;
  status: string;
  captured: boolean;
  readonly customer_id: string | null;
  readonly token_id: string | null;
  error_reason: string | null;
  readonly notes: Schema.Json;
}
interface Order {
  readonly id: string;
  readonly receipt: Schema.Json;
  readonly amount: number;
  readonly currency: Schema.Json;
  status: string;
  readonly customer_id: string | null;
  readonly notes: Schema.Json;
  readonly body: Body;
}

const seconds = now.getTime() / 1000;
const no = (description: string, reason = "NA") =>
  Response.json({ error: { code: "BAD_REQUEST_ERROR", description, reason } }, { status: 400 });
const list = (items: readonly object[]) => Response.json({ entity: "collection", items });

/** The parts of https://razorpay.com/docs/api that Pakshi uses. */
export class PretendRazorpay implements PretendCompany {
  readonly orders: Order[] = [];
  readonly paid: Payment[] = [];
  readonly refunds: object[] = [];
  /** What was settled on a day such as "2027-3-12", for the tests that write it. */
  readonly settlements = new Map<string, readonly object[]>();
  readonly disputes: object[] = [];
  /** The mandate of the buyer, or `null` once it is deleted. */
  mandate: { method: string; status: string } | null = { method: "upi", status: "confirmed" };
  /** Not every account knows `unique_receipt`, by one of the two pages that say what happens. */
  refusesRepeatedReceipts = false;
  #number = 0;
  readonly #id = (kind: string) => `${kind}_${(this.#number += 1)}`;

  readonly answer = async (request: Request) => {
    if (request.headers.get("authorization") !== `Basic ${btoa(`${keyId}:${keySecret}`)}`)
      return Response.json(
        { error: { code: "BAD_REQUEST_ERROR", description: "Authentication failed" } },
        { status: 401 },
      );
    const url = new URL(request.url);
    const [kind, id, part, , action] = url.pathname.replace("/v1/", "").split("/");
    const text = await request.text();
    const body = text ? decodeBody(text) : {};
    const asks = `${request.method} ${kind}${id === undefined ? "" : "/:id"}${part === undefined ? "" : `/${part}`}`;
    switch (asks) {
      case "GET orders": {
        const receipt = url.searchParams.get("receipt");
        return list(this.orders.filter((order) => receipt === null || order.receipt === receipt));
      }
      case "POST orders":
        return this.#order(body);
      case "GET orders/:id/payments":
        return list(this.paid.filter(({ order_id }) => order_id === id));
      case "POST customers":
        return Response.json({ id: "cust_1", ...body });
      case "GET customers/:id/tokens":
        return this.mandate
          ? Response.json({
              method: this.mandate.method,
              card: this.mandate.method === "card" ? { last4: "0153", network: "Visa" } : null,
              recurring: true,
              recurring_details: { status: this.mandate.status, failure_reason: null },
            })
          : no("The id provided does not exist");
      case "PUT customers/:id/tokens":
        if (this.mandate && action === "cancel") this.mandate.status = "cancellation_initiated";
        return Response.json({ status: "cancellation_initiated" });
      case "DELETE customers/:id/tokens":
        this.mandate = null;
        return Response.json({ deleted: true });
      case "POST payments/:id/create":
      case "POST payments/:id/recurring":
        return this.#charge(body);
      case "GET payments/:id":
        return Response.json(this.paid.find((payment) => payment.id === id));
      case "GET payments/:id/refunds":
        return list(this.refunds);
      case "POST payments/:id/refund": {
        const payment = this.paid.find((one) => one.id === id);
        if (!payment || Number(body["amount"]) > payment.amount)
          return no("The refund amount provided is greater than amount captured");
        if ((request.headers.get("x-refund-idempotency") ?? "").length < 10) return no("Bad key");
        const refund = { ...body, id: this.#id("rfnd"), currency: "INR", created_at: seconds };
        this.refunds.push({ ...refund, status: "processed" });
        return Response.json({ ...refund, status: "pending" });
      }
      case "GET payments":
        return list(this.paid);
      case "GET settlements/:id/combined": {
        const day = ["year", "month", "day"].map((part) => url.searchParams.get(part)).join("-");
        return list(this.settlements.get(day) ?? []);
      }
      case "GET refunds":
        return list([]);
      case "GET disputes": {
        const skip = Number(url.searchParams.get("skip"));
        const page = this.disputes.slice(skip, skip + 100);
        return Response.json({
          has_more: skip + 100 < this.disputes.length,
          ...(page.length > 0 && { items: page }),
        });
      }
    }
    throw new Error(`Razorpay has no ${asks}.`);
  };

  #order(body: Body) {
    const earlier = this.orders.find(({ receipt }) => receipt === body["receipt"]);
    if (earlier && this.refusesRepeatedReceipts)
      return no("Duplicate request. This request has already been processed.");
    if (earlier) return Response.json(earlier);
    const order: Order = {
      id: this.#id("order"),
      receipt: body["receipt"] ?? null,
      amount: Number(body["amount"]),
      currency: body["currency"] ?? null,
      status: "created",
      customer_id: body["customer_id"] === undefined ? null : "cust_1",
      notes: body["notes"] ?? [],
      body,
    };
    this.orders.push(order);
    return Response.json(order);
  }

  #charge(body: Body) {
    if (this.mandate?.status !== "confirmed")
      return no("Token is not active", "mandate_not_active");
    const order = this.orders.find(({ id }) => id === body["order_id"]);
    if (!order || order.amount !== body["amount"]) return no("The id provided does not exist");
    if (body["contact"] !== "+919876543210") return no("The contact field is required.");
    const payment = this.#payment(order, body["notes"] ?? []);
    // The bank warns the buyer first.
    payment.status = "created";
    payment.captured = false;
    order.status = "attempted";
    return Response.json({ razorpay_payment_id: payment.id });
  }

  #payment(order: Order, notes: Schema.Json) {
    const payment = {
      id: this.#id("pay"),
      order_id: order.id,
      amount: order.amount,
      status: "captured",
      captured: true,
      created_at: seconds,
      email: "asha@home.example",
      contact: "+919876543210",
      customer_id: order.customer_id,
      token_id: order.customer_id === null ? null : "token_1",
      error_reason: null,
      notes,
    };
    this.paid.push(payment);
    return payment;
  }

  readonly orderOf = (receipt: string) => this.orders.find((order) => order.receipt === receipt);

  readonly pay = (checkout: string) => {
    const order = this.orderOf(checkout);
    if (!order || order.status === "paid") return false;
    this.#payment(order, []);
    order.status = "paid";
    return true;
  };

  /** The bank has said yes, and Razorpay hasn't taken the money. */
  readonly payLater = (checkout: string) => {
    const isPaid = this.pay(checkout);
    Object.assign(this.paid.at(-1) ?? {}, { status: "authorized", captured: false });
    return isPaid;
  };
  readonly decline = (checkout: string) => {
    const order = this.orderOf(checkout);
    if (!order) return false;
    Object.assign(this.#payment(order, []), { status: "failed", captured: false });
    order.status = "attempted";
    return true;
  };

  readonly payments = (id: string) => this.orders.filter(({ receipt }) => receipt === id).length;
  readonly amountOf = (checkout: string) => String(this.orderOf(checkout)?.amount);
  readonly notice = async (checkout: string) => {
    const order = this.orderOf(checkout);
    const payment = this.paid.find(({ order_id }) => order_id === order?.id);
    return signed({ payment: { entity: payment }, order: { entity: order } });
  };
}

/** What a notice carries. */
export interface Payload {
  readonly [kind: string]: { readonly entity: object | undefined };
}

export async function signed(payload: Payload) {
  const body = JSON.stringify({ entity: "event", account_id: "acc_1", payload });
  const signature = createHmac("sha256", webhookSecret).update(body).digest("hex");
  return {
    headers: new Headers({ "x-razorpay-signature": signature }),
    body,
  };
}
