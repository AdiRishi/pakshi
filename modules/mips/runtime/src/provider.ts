import {
  latePaymentMillis,
  type PaymentProvider,
  type PaymentRequest,
  type PaymentSession,
  type PaymentCapability,
  supportsPayment,
} from "@pakshi/payment-service";
import * as Schema from "effect/Schema";

import { ciphertext } from "./notification.js";
import { iframeSource, paymentUrl } from "./payment-zone.js";
import { checkoutForReference, orderReference } from "./reference.js";

export interface MipsSettings {
  readonly apiOrigin: string;
  readonly paymentOrigin: string;
  readonly currencies: readonly ("EUR" | "MUR" | "ZAR" | "GBP" | "USD")[];
  readonly orderAmountUnit: "major" | "minor";
  readonly useOrderLink?: boolean;
  readonly merchant: string;
  readonly entityId: string;
  readonly operatorId: string;
  readonly operatorPassword: string;
  readonly username: string;
  readonly password: string;
  readonly salt: string;
  readonly cipherKey: string;
}

const identity = {
  id_order: Schema.NonEmptyString,
  id_merchant: Schema.optionalKey(Schema.String),
  id_entity: Schema.optionalKey(Schema.String),
};
const orders = Schema.Struct({
  operation_status: Schema.Literal("success"),
  orders: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        ...identity,
        order_status: Schema.NonEmptyString,
        amount: Schema.Finite,
        currency: Schema.NonEmptyString,
        order_link: Schema.optionalKey(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
});
const zone = Schema.Struct({
  answer: Schema.Union([
    Schema.Struct({
      operation_status: Schema.Literal("success"),
      payment_zone_data: Schema.NonEmptyString,
    }),
    Schema.Struct({ operation_status: Schema.Literal("fail") }),
  ]),
});
const notification = Schema.Struct({ ...identity, status: Schema.Literal("success") });
const decrypted = Schema.Union([
  Schema.Struct({ operation_status: Schema.Literal("fail") }),
  Schema.Struct({ status: Schema.Literal("fail") }),
  notification,
  Schema.Struct({ status: Schema.Literal("success"), data: notification }),
]);

function supported(request: PaymentRequest) {
  return (
    request.presentation === "embedded" &&
    Number.isSafeInteger(request.amount) &&
    request.amount >= 100 &&
    Math.round((request.amount / 100) * 100) === request.amount
  );
}

function order({ checkoutId, amount, currency }: PaymentRequest) {
  return { id_order: orderReference(checkoutId), currency, amount: amount / 100 };
}

export function mipsProvider(config: MipsSettings): PaymentProvider {
  const { merchant, entityId, operatorId, operatorPassword, username, password } = config;
  const capabilities: PaymentCapability[] = config.currencies.map((currency) => ({
    currency,
    presentation: "embedded",
  }));
  const authentify = {
    id_merchant: merchant,
    id_entity: entityId,
    id_operator: operatorId,
    operator_password: operatorPassword,
  };
  const authorization = "Basic " + btoa(username + ":" + password);

  async function post<S extends Schema.ConstraintDecoder<unknown>>(
    path: "load_payment_zone" | "orders_management" | "decrypt_imn_data",
    fields: Schema.JsonObject & { authentify: typeof authentify },
    schema: S,
  ): Promise<S["Type"]> {
    try {
      const response = await fetch(config.apiOrigin + "/api/" + path, {
        method: "POST",
        headers: { authorization, "content-type": "application/json", "user-agent": "Pakshi" },
        body: JSON.stringify(fields),
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error("mIPS request failed.");
      return Schema.decodeUnknownSync(schema)(await response.json());
    } catch {
      throw new Error("Could not verify the mIPS response.");
    }
  }

  function belongsToMerchant(record: {
    readonly id_merchant?: string;
    readonly id_entity?: string;
  }) {
    return (
      (record.id_merchant === undefined || record.id_merchant === merchant) &&
      (record.id_entity === undefined || record.id_entity === entityId)
    );
  }

  async function lookup(request: PaymentRequest) {
    const { currency, amount } = request;
    const original = order(request);
    const id = original.id_order;
    const result = await post(
      "orders_management",
      { authentify, instruction: "get_order_all_data", order: original },
      orders,
    );
    const [record, ...others] = result.orders ?? [];
    if (!record) return null;
    if (others.length || record.id_order !== id || !belongsToMerchant(record)) {
      throw new Error("Unexpected mIPS order.");
    }
    const expectedAmount = config.orderAmountUnit === "major" ? original.amount : amount;
    if (record.amount !== expectedAmount || record.currency !== currency) {
      throw new Error("mIPS order terms mismatch.");
    }
    return record;
  }

  function terms({ checkoutId, amount, currency }: PaymentRequest) {
    return { id: orderReference(checkoutId), checkoutId, amount, currency };
  }

  async function sessionFor(
    request: PaymentRequest,
    record: Awaited<ReturnType<typeof lookup>>,
    zoneHtml?: string,
  ): Promise<PaymentSession> {
    const session = terms(request);
    switch (record?.order_status) {
      case "success":
        return { ...session, status: "paid", paymentId: session.id };
      case "expired":
      case "cancelled":
        return { ...session, status: "expired" };
      case "waiting": {
        const src = zoneHtml
          ? await iframeSource(zoneHtml)
          : config.useOrderLink && record.order_link;
        if (src) {
          return {
            ...session,
            status: "open",
            action: {
              kind: "embedded",
              provider: "mips",
              url: paymentUrl(src, config.paymentOrigin),
            },
          };
        }
      }
    }
    return { ...session, status: "pending" };
  }

  async function find(request: PaymentRequest) {
    const record = await lookup(request);
    return record && sessionFor(request, record);
  }

  async function original(request: PaymentRequest, sessionId: string) {
    if (orderReference(request.checkoutId) !== sessionId)
      throw new Error("mIPS checkout mismatch.");
    return lookup(request);
  }

  return {
    provider: "mips",
    merchant,
    capabilities,
    async start(request) {
      if (!supportsPayment(capabilities, request) || !supported(request)) {
        return { status: "rejected" };
      }
      const original = order(request);
      const { answer } = await post(
        "load_payment_zone",
        {
          authentify,
          order: original,
          iframe_behavior: { custom_redirection_url: request.returnUrl, language: "EN" },
          request_mode: "simple",
          touchpoint: "web",
        },
        zone,
      );
      const record = await lookup(request);
      if (answer.operation_status === "success")
        return sessionFor(request, record, answer.payment_zone_data);
      // A repeated start can fail because the order already exists.
      return record ? sessionFor(request, record) : { status: "rejected" };
    },
    find,
    async read(request, sessionId) {
      return sessionFor(request, await original(request, sessionId));
    },
    async expire(request, sessionId) {
      const record = await original(request, sessionId);
      // mIPS cannot close an order. Pakshi stops offering it and still honours a late payment.
      return !record || record.order_status === "waiting" || record.order_status === "fail"
        ? { ...terms(request), status: "expired", lateUntil: request.expiresAt + latePaymentMillis }
        : sessionFor(request, record);
    },
    acknowledgement: "success",
    // mIPS reports neither refunds nor disputes.
    async reversals() {
      return [];
    },
    async check() {
      // mIPS only looks up an order for an operator of this merchant.
      const id_order = orderReference(crypto.randomUUID());
      await post(
        "orders_management",
        {
          authentify,
          instruction: "get_order_all_data",
          order: { id_order, currency: config.currencies[0] ?? "MUR", amount: 1 },
        },
        orders,
      );
    },
    // Only mIPS can tell whether a notice is genuine, by decrypting it.
    async verify(body) {
      const encrypted = ciphertext(body);
      return encrypted ? { encrypted } : "forged";
    },
    async decrypt(encrypted) {
      const reply = await post(
        "decrypt_imn_data",
        {
          authentify,
          salt: config.salt,
          cipher_key: config.cipherKey,
          received_crypted_data: encrypted,
        },
        decrypted,
      );
      if ("operation_status" in reply || reply.status === "fail") return null;
      const notice = "data" in reply ? reply.data : reply;
      if (!belongsToMerchant(notice)) return null;
      const checkoutId = checkoutForReference(notice.id_order);
      return checkoutId ? { checkoutId, sessionId: notice.id_order } : null;
    },
  };
}
