import {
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

const origin = Schema.String.check(Schema.isPattern(/^https:\/\/(?:[a-z0-9-]+\.)+mips\.mu$/u));
const settings = Schema.Struct({
  mode: Schema.Literal("sandbox"),
  apiOrigin: origin,
  paymentOrigin: origin,
  currencies: Schema.Array(Schema.Literals(["EUR", "MUR", "ZAR", "GBP", "USD"])),
  orderAmountUnit: Schema.Literals(["major", "minor"]),
  useOrderLink: Schema.optionalKey(Schema.Boolean),
  merchant: Schema.NonEmptyString,
  entityId: Schema.NonEmptyString,
  operatorId: Schema.NonEmptyString,
  operatorPassword: Schema.NonEmptyString,
  username: Schema.NonEmptyString,
  password: Schema.NonEmptyString,
  salt: Schema.NonEmptyString,
  cipherKey: Schema.NonEmptyString,
});
export type MipsSettings = typeof settings.Type;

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
  answer: Schema.Struct({
    operation_status: Schema.Literal("success"),
    payment_zone_data: Schema.NonEmptyString,
  }),
});
const notification = Schema.Struct({ ...identity, status: Schema.Literal("success") });
const decrypted = Schema.Union([
  Schema.Struct({ operation_status: Schema.Literal("fail") }),
  Schema.Struct({ status: Schema.Literal("fail") }),
  notification,
  Schema.Struct({ status: Schema.Literal("success"), data: notification }),
]);

function order(request: PaymentRequest) {
  if (
    request.presentation !== "embedded" ||
    !Number.isSafeInteger(request.amount) ||
    request.amount < 100 ||
    Math.round((request.amount / 100) * 100) !== request.amount
  ) {
    throw new Error("Unsupported mIPS payment.");
  }
  return {
    id_order: orderReference(request.checkoutId),
    currency: request.currency,
    amount: request.amount / 100,
  };
}

export function mipsProvider(config: MipsSettings): PaymentProvider {
  if (!Schema.is(settings)(config)) {
    throw new Error("Expected the mIPS merchant's sandbox configuration.");
  }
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

  async function reconcile(
    request: PaymentRequest,
    original: ReturnType<typeof order>,
    zoneHtml?: string,
  ): Promise<PaymentSession> {
    const { checkoutId, currency, amount } = request;
    const id = original.id_order;
    const result = await post(
      "orders_management",
      { authentify, instruction: "get_order_all_data", order: original },
      orders,
    );
    const terms = { id, checkoutId, amount, currency };
    const [record, ...others] = result.orders ?? [];
    if (!record) return { ...terms, status: "pending" };
    if (others.length || record.id_order !== id || !belongsToMerchant(record)) {
      throw new Error("Unexpected mIPS order.");
    }
    const expectedAmount = config.orderAmountUnit === "major" ? original.amount : amount;
    if (record.amount !== expectedAmount || record.currency !== currency) {
      throw new Error("mIPS order terms mismatch.");
    }
    switch (record.order_status) {
      case "success":
        return { ...terms, status: "paid", paymentId: id };
      case "expired":
      case "cancelled":
        return { ...terms, status: "expired" };
      case "waiting": {
        const src = zoneHtml
          ? await iframeSource(zoneHtml)
          : config.useOrderLink && record.order_link;
        if (src) {
          return {
            ...terms,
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
    return { ...terms, status: "pending" };
  }

  return {
    provider: "mips",
    merchant,
    capabilities,
    async start(request) {
      if (!supportsPayment(capabilities, request)) {
        throw new Error("Unsupported mIPS payment.");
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
      return reconcile(request, original, answer.payment_zone_data);
    },
    async recover(request) {
      return reconcile(request, order(request));
    },
    async read(request, sessionId) {
      const original = order(request);
      if (original.id_order !== sessionId) throw new Error("mIPS checkout mismatch.");
      return reconcile(request, original);
    },
    async verify(body) {
      const encrypted = ciphertext(body);
      if (!encrypted) return null;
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
