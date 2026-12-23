import {
  type PaymentCapability,
  type PaymentProvider,
  type PaymentRequest,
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
    payment.status === "captured" &&
    payment.captured &&
    payment.order_id === orderId &&
    payment.amount === terms.amount &&
    payment.currency === terms.currency
  );
}

export function razorpayProvider({
  merchant,
  keyId,
  keySecret,
  webhookSecret,
  capabilities,
  enableRefunds,
}: RazorpaySettings): PaymentProvider {
  if (
    !/^rzp_test_\w+$/u.test(keyId) ||
    !/^acc_\w+$/u.test(merchant) ||
    !keySecret ||
    !webhookSecret
  ) {
    throw new Error("Expected Razorpay test credentials and a merchant account ID.");
  }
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
      order.status === "created" &&
      order.amount_due === amount &&
      order.amount_paid === 0 &&
      order.attempts === 0
    ) {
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
        return { ...terms, status: "paid", paymentId: payment.id };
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
        if (items.length > 0) return { ...terms, status: "pending" };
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
        return { ...terms, status: "paid", paymentId: payment.id };
      }
    }
    return { ...terms, status: "pending" };
  }

  function read(input: PaymentRequest, id: string) {
    return input.presentation === "hosted" ? linkSession(input, id) : orderSession(input, id);
  }

  async function recover(input: PaymentRequest) {
    const reference = encodeURIComponent(input.checkoutId);
    const matches =
      input.presentation === "hosted"
        ? (
            await request("payment_links?reference_id=" + reference, api.links)
          ).payment_links.filter((link) => link.reference_id === input.checkoutId)
        : (await request("orders?receipt=" + reference, api.orders)).items.filter(
            (order) => order.receipt === input.checkoutId,
          );
    const [found] = matches;
    return found && matches.length === 1 ? read(input, found.id) : null;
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
      status:
        refund.status === "processed"
          ? "succeeded"
          : refund.status === "failed"
            ? "failed"
            : "pending",
    };
  }

  const provider: PaymentProvider = {
    provider: "razorpay",
    merchant,
    capabilities,
    async start(input) {
      const { checkoutId, amount, currency, presentation, title, returnUrl } = input;
      if (
        !supportsPayment(capabilities, input) ||
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        (currency === "INR" && amount < 100) ||
        !checkoutId ||
        checkoutId.length > 40
      ) {
        throw new Error("Unsupported Razorpay payment.");
      }
      const terms = { amount, currency, notes: { pakshi_merchant: merchant } };
      const hosted = presentation === "hosted";
      const body = hosted
        ? {
            ...terms,
            reference_id: checkoutId,
            description: title,
            accept_partial: false,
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
        const original = await recover(input);
        if (!original) throw error;
        return original;
      }
      return read(input, id);
    },
    read,
    recover,
    async verify(body, headers) {
      const notice = await signedNotice(
        body,
        headers.get("x-razorpay-signature"),
        webhookSecret,
        merchant,
      );
      if (!notice) return null;
      const { payload } = notice;
      if ("payment_link" in payload) {
        const link = payload.payment_link.entity;
        return { sessionId: link.id, checkoutId: link.reference_id };
      }
      if ("order" in payload) {
        const order = payload.order.entity;
        if (payload.payment && payload.payment.entity.order_id !== order.id) return null;
        return { sessionId: order.id, checkoutId: order.receipt };
      }
      const id = payload.payment.entity.order_id;
      const order = await request("orders/" + id, api.order);
      if (order.id !== id || order.notes.pakshi_merchant !== merchant) return null;
      return { sessionId: order.id, checkoutId: order.receipt };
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
        const session = payment.id.startsWith("plink_")
          ? await linkSession(payment, payment.id)
          : await orderSession(payment, payment.id);
        // A completed full refund changes the payment status from captured to refunded.
        if (session.status === "pending") {
          const { items } = await request(
            "payments/" + encodeURIComponent(payment.paymentId) + "/refunds?count=100",
            api.refunds,
          );
          const matches = items.filter((item) => item.receipt === reference);
          const [existing] = matches;
          if (existing && matches.length === 1) return readRefund(input, existing.id);
        }
        if (session.status !== "paid" || session.paymentId !== payment.paymentId) {
          throw new Error("Razorpay payment mismatch.");
        }
        const refund = await request(
          "payments/" + session.paymentId + "/refund",
          api.refund,
          JSON.stringify({ amount, receipt: reference, speed: "normal" }),
          reference,
        );
        return readRefund(input, refund.id);
      },
      read: readRefund,
    },
  };
}
