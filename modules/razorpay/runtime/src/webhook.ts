import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { linkId, orderId, paymentId } from "./api.js";

const envelope = { entity: Schema.Literal("event"), account_id: Schema.NonEmptyString };
const payment = Schema.Struct({ entity: Schema.Struct({ order_id: orderId }) });
const reversal = Schema.Struct({ entity: Schema.Struct({ payment_id: paymentId }) });
const notice = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({
        ...envelope,
        event: Schema.Literals([
          "payment_link.paid",
          "payment_link.expired",
          "payment_link.cancelled",
        ]),
        payload: Schema.Struct({
          payment_link: Schema.Struct({
            entity: Schema.Struct({ id: linkId, reference_id: Schema.NonEmptyString }),
          }),
        }),
      }),
      Schema.Struct({
        ...envelope,
        event: Schema.Literal("order.paid"),
        payload: Schema.Struct({
          order: Schema.Struct({
            entity: Schema.Struct({ id: orderId, receipt: Schema.NonEmptyString }),
          }),
          payment: Schema.optionalKey(payment),
        }),
      }),
      Schema.Struct({
        ...envelope,
        event: Schema.Literals(["payment.captured", "payment.authorized", "payment.failed"]),
        payload: Schema.Struct({ payment }),
      }),
      Schema.Struct({
        ...envelope,
        event: Schema.Literals(["refund.created", "refund.processed", "refund.failed"]),
        payload: Schema.Struct({ refund: reversal }),
      }),
      Schema.Struct({
        ...envelope,
        event: Schema.Literals([
          "payment.dispute.created",
          "payment.dispute.won",
          "payment.dispute.lost",
          "payment.dispute.closed",
          "payment.dispute.under_review",
          "payment.dispute.action_required",
        ]),
        payload: Schema.Struct({ dispute: reversal }),
      }),
    ]),
  ),
);

const encoder = new TextEncoder();

export async function signedNotice(
  body: string,
  signature: string | null,
  secret: string,
  merchant: string,
) {
  if (!signature || !/^[a-f0-9]{64}$/iu.test(signature)) return null;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    Uint8Array.fromHex(signature),
    encoder.encode(body),
  );
  if (!valid) return null;
  const event = Option.getOrNull(notice(body));
  if (event?.account_id !== merchant) return null;
  return event;
}
