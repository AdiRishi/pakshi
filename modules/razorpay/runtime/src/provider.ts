import {
  latePaymentMillis,
  type PaymentCapability,
  type PaymentProvider,
  type PaymentRequest,
  type PaymentReversal,
  type PaymentSession,
  type PaymentRefund,
  type RefundRequest,
  supportsPayment,
} from "@pakshi/payment-service";

import * as api from "./api.js";
import { signedNotice } from "./webhook.js";

export interface RazorpaySettings {
  readonly merchant: string;
  readonly keyId: string;
  readonly keySecret: string;
  readonly webhookSecret: string;
  readonly capabilities: readonly PaymentCapability[];
  readonly enableRefunds?: boolean;
}

type Terms = Pick<PaymentRequest, "checkoutId" | "amount" | "currency">;

function capturedPayment(terms: Terms, orderId: string, payment: typeof api.payment.Type) {
  return (
    // A refund in the dashboard can arrive before Pakshi has seen the payment.
    (payment.status === "captured" || payment.status === "refunded") &&
    payment.captured &&
    payment.order_id === orderId &&
    payment.amount === terms.amount &&
    payment.currency === terms.currency
  );
}

const settled = ({ id, created_at }: typeof api.payment.Type) =>
  ({
    status: "paid",
    paymentId: id,
    ...(created_at !== undefined && { paidAt: created_at * 1000 }),
  }) as const;

function refundStatus(status: string): PaymentRefund["status"] {
  if (status === "processed") return "succeeded";
  return status === "failed" ? "failed" : "pending";
}

function disputeStatus(status: string): PaymentRefund["status"] {
  if (status === "lost") return "succeeded";
  return status === "won" || status === "closed" ? "failed" : "pending";
}

/** A bank's early query takes no money, and a refund can still settle it. */
function isQuery({ phase, status }: { phase: string; status: string }) {
  return (phase === "fraud" || phase === "retrieval") && status !== "lost";
}

/** A declined card leaves the order open. Razorpay returns an authorised payment that isn't captured. */
function inFlight(payments: readonly (typeof api.payment.Type)[]) {
  return payments.some(({ status }) => status === "authorized" || status === "captured");
}

export function razorpayProvider({
  merchant,
  keyId,
  keySecret,
  webhookSecret,
  capabilities,
  enableRefunds,
}: RazorpaySettings): PaymentProvider {
  const request = api.razorpayApi(keyId, keySecret);

  async function orderSession(
    { checkoutId, currency, amount }: Terms,
    id: string,
  ): Promise<PaymentSession> {
    const path = "orders/" + encodeURIComponent(id);
    const order = await request(path, api.order);
    if (
      order.id !== id ||
      order.receipt !== checkoutId ||
      order.amount !== amount ||
      order.currency !== currency ||
      order.notes.pakshi_merchant !== merchant
    ) {
      throw new Error("Razorpay order mismatch.");
    }
    const terms = { id, checkoutId, currency, amount };
    if (
      (order.status === "created" || order.status === "attempted") &&
      order.amount_due === amount &&
      order.amount_paid === 0
    ) {
      if (order.attempts > 0) {
        const { items } = await request(path + "/payments", api.payments);
        if (inFlight(items)) return { ...terms, status: "pending" };
      }
      return {
        ...terms,
        status: "open",
        action: { kind: "embedded", provider: "razorpay", keyId, orderId: id, amount, currency },
      };
    }
    if (order.status === "paid" && order.amount_paid === amount && order.amount_due === 0) {
      const { items } = await request(path + "/payments", api.payments);
      const captured = items.filter((payment) => payment.captured);
      const [payment] = captured;
      if (payment && captured.length === 1 && capturedPayment(terms, id, payment)) {
        return { ...terms, ...settled(payment) };
      }
    }
    return { ...terms, status: "pending" };
  }

  async function linkSession(
    { checkoutId, currency, amount }: Terms,
    id: string,
  ): Promise<PaymentSession> {
    const link = await request("payment_links/" + encodeURIComponent(id), api.link);
    if (
      link.id !== id ||
      link.reference_id !== checkoutId ||
      link.amount !== amount ||
      link.currency !== currency ||
      link.notes.pakshi_merchant !== merchant
    ) {
      throw new Error("Razorpay payment link mismatch.");
    }
    const terms = { id, checkoutId, currency, amount };
    if (link.amount_paid === 0 && !link.payments?.length) {
      // Payment Links only list captures. An underlying order can still be awaiting capture.
      if (link.order_id) {
        const { items } = await request("orders/" + link.order_id + "/payments", api.payments);
        if (inFlight(items)) return { ...terms, status: "pending" };
      }
      if (link.status === "created") {
        if (!link.short_url.startsWith("https://rzp.io/")) {
          throw new Error("Invalid Razorpay payment link.");
        }
        return { ...terms, status: "open", action: { kind: "hosted", url: link.short_url } };
      }
      if (link.status === "expired" || link.status === "cancelled") {
        return { ...terms, status: "expired" };
      }
    }
    const entry = link.payments?.[0];
    if (
      link.status === "paid" &&
      link.amount_paid === amount &&
      link.order_id &&
      link.payments?.length === 1 &&
      entry?.status === "captured" &&
      entry.amount === amount
    ) {
      const payment = await request("payments/" + entry.payment_id, api.payment);
      if (payment.id === entry.payment_id && capturedPayment(terms, link.order_id, payment)) {
        return { ...terms, ...settled(payment) };
      }
    }
    return { ...terms, status: "pending" };
  }

  function read(input: PaymentRequest, id: string) {
    return input.presentation === "hosted" ? linkSession(input, id) : orderSession(input, id);
  }

  async function find(input: PaymentRequest) {
    const reference = encodeURIComponent(input.checkoutId);
    const matches =
      input.presentation === "hosted"
        ? (
            await request("payment_links?reference_id=" + reference, api.links)
          ).payment_links.filter((link) => link.reference_id === input.checkoutId)
        : (await request("orders?receipt=" + reference, api.orders)).items.filter(
            (order) => order.receipt === input.checkoutId,
          );
    const [found, ...others] = matches;
    if (others.length) throw new Error("Ambiguous Razorpay checkout.");
    return found ? read(input, found.id) : null;
  }

  async function readRefund(
    { payment, amount, reference }: RefundRequest,
    id: string,
  ): Promise<PaymentRefund> {
    const refund = await request("refunds/" + encodeURIComponent(id), api.refund);
    if (
      refund.id !== id ||
      refund.payment_id !== payment.paymentId ||
      refund.amount !== amount ||
      refund.currency !== payment.currency ||
      refund.receipt !== reference
    ) {
      throw new Error("Razorpay refund mismatch.");
    }
    return {
      id,
      paymentId: refund.payment_id,
      amount,
      currency: refund.currency,
      status: refundStatus(refund.status),
    };
  }

  async function refundsOf(paymentId: string) {
    const path = "payments/" + encodeURIComponent(paymentId) + "/refunds?count=100";
    return (await request(path, api.refunds)).items;
  }

  async function findRefund(input: RefundRequest) {
    const items = await refundsOf(input.payment.paymentId);
    const existing = items.find((item) => item.receipt === input.reference);
    return existing ? readRefund(input, existing.id) : null;
  }

  async function reversals(
    { createdAt, currency }: PaymentRequest,
    paymentId: string,
  ): Promise<PaymentReversal[]> {
    const refunds = await refundsOf(paymentId);
    const disputes: NonNullable<(typeof api.disputes.Type)["items"]>[number][] = [];
    // Razorpay cannot filter disputes by payment.
    for (let skip = 0, more = true; more; skip += 100) {
      const from = Math.floor(createdAt / 1000);
      const page = await request(`disputes?from=${from}&count=100&skip=${skip}`, api.disputes);
      const items = page.items ?? [];
      disputes.push(...items.filter((item) => item.payment_id === paymentId && !isQuery(item)));
      more = page.has_more ?? false;
    }
    if ([...refunds, ...disputes].some((item) => item.currency !== currency))
      throw new Error("Razorpay reversal mismatch.");
    return [
      ...refunds.map(({ id, receipt, amount, status, created_at }) => ({
        id,
        kind: "refund" as const,
        reference: receipt ?? null,
        amount,
        status: refundStatus(status),
        ...(created_at !== undefined && { returnedAt: created_at * 1000 }),
      })),
      ...disputes.map(({ id, amount, status }) => ({
        id,
        kind: "dispute" as const,
        reference: null,
        amount,
        status: disputeStatus(status),
      })),
    ];
  }

  const provider: PaymentProvider = {
    provider: "razorpay",
    merchant,
    capabilities,
    async start(input) {
      const { checkoutId, amount, currency, presentation, title, email, returnUrl } = input;
      if (
        !supportsPayment(capabilities, input) ||
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        (currency === "INR" && amount < 100) ||
        !checkoutId ||
        checkoutId.length > 40
      ) {
        return { status: "rejected" };
      }
      const terms = { amount, currency, notes: { pakshi_merchant: merchant } };
      const hosted = presentation === "hosted";
      const body = hosted
        ? {
            ...terms,
            reference_id: checkoutId,
            description: title,
            customer: { email },
            accept_partial: false,
            expire_by: Math.floor(input.expiresAt / 1000),
            notify: { sms: false, email: false },
            callback_url: returnUrl,
            callback_method: "get",
          }
        : { ...terms, receipt: checkoutId, partial_payment: false };
      let id: string;
      try {
        const created = await request(
          hosted ? "payment_links" : "orders",
          hosted ? api.createdLink : api.createdOrder,
          JSON.stringify(body),
        );
        id = created.id;
      } catch (error) {
        // A racing create with the same receipt or link reference is rejected.
        const original = await find(input);
        if (original) return original;
        if (error instanceof api.Refused) return { status: "rejected" };
        throw error;
      }
      return read(input, id);
    },
    read,
    find,
    async expire(input, id) {
      if (input.presentation === "hosted") {
        try {
          await request(
            "payment_links/" + encodeURIComponent(id) + "/cancel",
            api.createdLink,
            "{}",
          );
        } catch (error) {
          // Razorpay refuses once the link is paid, cancelled or expired.
          if (!(error instanceof api.Refused)) throw error;
        }
        return linkSession(input, id);
      }
      // Razorpay cannot close an Order. Pakshi stops offering it and still honours a late payment.
      const session = await orderSession(input, id);
      if (session.status !== "open") return session;
      const { checkoutId, amount, currency } = input;
      const lateUntil = input.expiresAt + latePaymentMillis;
      return { id, checkoutId, amount, currency, status: "expired", lateUntil };
    },
    reversals,
    async check(latest) {
      if (!latest) {
        await request("orders?count=1", api.orders);
        return;
      }
      const path = latest.presentation === "hosted" ? "payment_links/" : "orders/";
      let owner: string | undefined;
      try {
        const { notes } = await request(path + encodeURIComponent(latest.sessionId), api.owned);
        owner = notes.pakshi_merchant;
      } catch (error) {
        // Razorpay knows this key, but not that checkout. So it belongs to another account.
        if (!(error instanceof api.Refused)) throw error;
      }
      if (owner === undefined ? latest.merchant === merchant : owner !== merchant)
        throw new Error("The Razorpay key belongs to another account.");
    },
    async verify(body, headers) {
      const payload = await signedNotice(
        body,
        headers.get("x-razorpay-signature"),
        webhookSecret,
        merchant,
      );
      if (payload === "forged" || payload === "unrelated") return payload;
      if ("refund" in payload) return { paymentId: payload.refund.entity.payment_id };
      if ("dispute" in payload) return { paymentId: payload.dispute.entity.payment_id };
      if ("payment_link" in payload) {
        const link = payload.payment_link.entity;
        return { sessionId: link.id, checkoutId: link.reference_id };
      }
      if ("order" in payload) {
        const order = payload.order.entity;
        return { sessionId: order.id, checkoutId: order.receipt };
      }
      return { sessionId: payload.payment.entity.order_id };
    },
  };
  if (!enableRefunds) return provider;
  return {
    ...provider,
    refunds: {
      async start(input) {
        const { payment, amount, reference } = input;
        if (
          !/^[\w-]{10,}$/u.test(reference) ||
          !Number.isSafeInteger(amount) ||
          amount <= 0 ||
          amount > payment.amount
        ) {
          throw new Error("Invalid Razorpay refund.");
        }
        const path = "payments/" + encodeURIComponent(payment.paymentId);
        const charge = await request(path, api.payment);
        if (
          charge.id !== payment.paymentId ||
          charge.amount !== payment.amount ||
          charge.currency !== payment.currency
        ) {
          throw new Error("Razorpay payment mismatch.");
        }
        // A completed full refund changes the payment status from captured to refunded.
        if (charge.status === "refunded")
          return (await findRefund(input)) ?? { status: "rejected" };
        let id: string;
        try {
          const refund = await request(
            path + "/refund",
            api.refund,
            JSON.stringify({ amount, receipt: reference, speed: "normal" }),
            reference,
          );
          id = refund.id;
        } catch (error) {
          if (!(error instanceof api.Refused)) throw error;
          // Razorpay also refuses to repeat a refund that an earlier request made.
          const existing = await findRefund(input);
          if (existing) return existing;
          // The refund exists, but the list doesn't show it yet.
          if (/duplicate receipt|already been processed/iu.test(error.description)) throw error;
          return { status: "rejected" };
        }
        return readRefund(input, id);
      },
    },
  };
}
