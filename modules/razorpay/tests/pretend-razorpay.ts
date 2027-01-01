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
  readonly currency: Schema.Json;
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
  readonly attempts: Payment[] = [];
  readonly refunds: {
    id: string;
    payment_id: string;
    amount: number;
    status: string;
    [key: string]: Schema.Json;
  }[] = [];
  readonly #refundKeys = new Map<string, { text: string; response: object }>();
  refundInFlight = false;
  /** What was settled on a day such as "2027-3-12", for the tests that write it. */
  readonly settlements = new Map<string, readonly object[]>();
  readonly disputes: object[] = [];
  disputePageSize = 100;
  /** The mandate of the buyer, or `null` once it is deleted. */
  mandate: { method: string; status: string } | null = null;
  /** Not every account knows `unique_receipt`, by one of the two pages that say what happens. */
  refusesRepeatedReceipts = false;
  refusesCancellation = false;
  refusesTokenRead = false;
  loseDebitReply = false;
  orderPayments: readonly Payment[] | null = null;
  #number = 0;
  readonly #id = (kind: string) => `${kind}_${(this.#number += 1)}`;

  readonly answer = async (request: Request) => {
    if (request.headers.get("authorization") !== `Basic ${btoa(`${keyId}:${keySecret}`)}`)
      return Response.json(
        { error: { code: "BAD_REQUEST_ERROR", description: "Authentication failed" } },
        { status: 401 },
      );
    const url = new URL(request.url);
    const [kind, id, part, token, action] = url.pathname.replace("/v1/", "").split("/");
    const text = await request.text();
    const body = text ? decodeBody(text) : {};
    const page = (items: readonly object[]) => {
      const skip = Number(url.searchParams.get("skip"));
      const count = Number(url.searchParams.get("count") ?? 10);
      return list(items.slice(skip, skip + count));
    };
    const asks = `${request.method} ${kind}${id === undefined ? "" : "/:id"}${part === undefined ? "" : `/${part}`}`;
    switch (asks) {
      case "GET orders": {
        const receipt = url.searchParams.get("receipt");
        return page(this.orders.filter((order) => receipt === null || order.receipt === receipt));
      }
      case "POST orders":
        return this.#order(body);
      case "GET orders/:id/payments":
        return list(this.orderPayments ?? this.attempts.filter(({ order_id }) => order_id === id));
      case "POST customers":
        return Response.json({ id: "cust_1", ...body });
      case "GET customers/:id/tokens":
        if (this.refusesTokenRead) return no("Cannot fetch this token");
        if (!token) return list(this.mandate ? [{ id: "token_1" }] : []);
        return this.mandate && token === "token_1" && id === "cust_1"
          ? Response.json({
              id: token,
              method: this.mandate.method,
              card: this.mandate.method === "card" ? { last4: "0153", network: "Visa" } : null,
              recurring: true,
              recurring_details: { status: this.mandate.status, failure_reason: null },
            })
          : no("The id provided does not exist");
      case "PUT customers/:id/tokens":
        if (this.refusesCancellation) return no("Cannot cancel this mandate");
        if (this.mandate && action === "cancel") this.mandate.status = "cancellation_initiated";
        return Response.json({ status: "cancellation_initiated" });
      case "DELETE customers/:id/tokens":
        if (this.refusesCancellation) return no("Cannot remove this token");
        this.mandate = null;
        return Response.json({ deleted: true });
      case "POST payments/:id/recurring":
        return id === "create" ? this.#charge(body) : no("Unknown payment endpoint");
      case "GET payments/:id":
        return Response.json(this.attempts.find((payment) => payment.id === id));
      case "GET payments/:id/refunds":
        return page(this.refunds.filter((one) => one.payment_id === id));
      case "POST payments/:id/refund": {
        const payment = this.attempts.find((one) => one.id === id);
        const key = request.headers.get("x-refund-idempotency") ?? "";
        if (!/^[a-zA-Z0-9_-]{10,}$/u.test(key)) return no("Bad key");
        if (this.refundInFlight) return Response.json({}, { status: 409 });
        const prior = this.#refundKeys.get(key);
        if (prior)
          return prior.text === text ? Response.json(prior.response) : no("Different refund");
        const amount = Number(body["amount"]);
        const returned = this.refunds
          .filter((one) => one.payment_id === id && one.status !== "failed")
          .reduce((total, one) => total + one.amount, 0);
        if (!payment || amount + returned > payment.amount)
          return no("The refund amount provided is greater than amount captured");
        const refund = {
          ...body,
          id: this.#id("rfnd"),
          payment_id: payment.id,
          amount,
          currency: payment.currency,
          created_at: seconds,
        };
        this.refunds.push({ ...refund, status: "processed" });
        const response = { ...refund, status: "pending" };
        this.#refundKeys.set(key, { text, response });
        return Response.json(response);
      }
      case "GET payments":
        return page(this.attempts);
      case "GET settlements/:id/combined": {
        const day = ["year", "month", "day"].map((part) => url.searchParams.get(part)).join("-");
        return page(this.settlements.get(day) ?? []);
      }
      case "GET refunds":
        return page(this.refunds);
      case "GET disputes": {
        const skip = Number(url.searchParams.get("skip"));
        const page = this.disputes.slice(skip, skip + this.disputePageSize);
        return Response.json({
          has_more: skip + page.length < this.disputes.length,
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
    if (earlier && body["unique_receipt"] === true) return Response.json(earlier);
    if (body["token"]) {
      const method = body["method"];
      if (method !== "upi" && method !== "card") return no("Registration method required");
      if (body["customer_id"] !== "cust_1") return no("Unknown customer");
    }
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
    if (!order || order.amount !== body["amount"] || order.currency !== body["currency"])
      return no("Invalid payment order");
    if (
      body["customer_id"] !== "cust_1" ||
      body["token"] !== "token_1" ||
      body["recurring"] !== true ||
      (this.mandate.method === "upi" && body["method"] !== "upi")
    )
      return no("Invalid recurring payment");
    if (body["contact"] !== "+919876543210") return no("The contact field is required.");
    const payment = this.#payment(order, body["notes"] ?? []);
    // The bank warns the buyer first.
    payment.status = "created";
    payment.captured = false;
    order.status = "attempted";
    if (this.loseDebitReply) throw new TypeError("Connection lost");
    return Response.json({ razorpay_payment_id: payment.id });
  }

  #payment(order: Order, notes: Schema.Json) {
    const payment = {
      id: this.#id("pay"),
      order_id: order.id,
      currency: order.currency,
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
    this.attempts.push(payment);
    return payment;
  }

  readonly orderOf = (receipt: string) => this.orders.find((order) => order.receipt === receipt);

  readonly pay = (checkout: string) => {
    const order = this.orderOf(checkout);
    if (!order || order.status === "paid") return false;
    const method = order.body["method"];
    if (order.body["token"] && (method === "upi" || method === "card"))
      this.mandate = { method, status: "confirmed" };
    this.#payment(order, []);
    order.status = "paid";
    return true;
  };

  /** The bank has said yes, and Razorpay hasn't taken the money. */
  readonly payLater = (checkout: string) => {
    const order = this.orderOf(checkout);
    if (!order || order.status === "paid") return false;
    Object.assign(this.#payment(order, []), { status: "authorized", captured: false });
    order.status = "attempted";
    return true;
  };
  readonly decline = (checkout: string) => {
    const order = this.orderOf(checkout);
    if (!order) return false;
    Object.assign(this.#payment(order, []), { status: "failed", captured: false });
    order.status = "attempted";
    return true;
  };

  readonly payments = (id: string) => {
    const orders = this.orders.filter(({ receipt }) => receipt === id);
    const attempts = this.attempts.filter(({ order_id }) =>
      orders.some((order) => order.id === order_id),
    );
    return Math.max(orders.length, attempts.length);
  };
  readonly amountOf = (checkout: string) => String(this.orderOf(checkout)?.amount);
  readonly notice = async (checkout: string) => {
    const order = this.orderOf(checkout);
    const payment = this.attempts.find(({ order_id }) => order_id === order?.id);
    return signed({ payment: { entity: payment }, order: { entity: order } });
  };
}

/** What a notice carries. */
export interface Payload {
  readonly [kind: string]: { readonly entity: object | undefined };
}

export async function signed(payload: Payload, account = "acc_1Walks") {
  const body = JSON.stringify({ entity: "event", account_id: account, payload });
  const signature = createHmac("sha256", webhookSecret).update(body).digest("hex");
  return {
    headers: new Headers({ "x-razorpay-signature": signature }),
    body,
  };
}
