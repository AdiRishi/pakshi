import { type Notice, NoticeForged } from "@repo/payments/provider";
import { isSigned } from "@repo/payments/provider-tools";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

import { decodeEvent, ourNotes } from "./objects.ts";

/** What to turn on for the webhook, in Razorpay's Dashboard. No API does it for an own account. */
export const noticeEvents = [
  "order.paid",
  "payment.authorized",
  "payment.captured",
  "payment.failed",
  "refund.processed",
  "refund.failed",
  "payment.dispute.created",
  "payment.dispute.won",
  "payment.dispute.lost",
  "payment.dispute.closed",
] as const;

/** https://razorpay.com/docs/webhooks/validate-test#validate-webhooks */
export const readNotice = Effect.fnUntraced(function* (
  secret: Redacted.Redacted,
  { headers, body }: { readonly headers: Headers; readonly body: string },
): Effect.fn.Return<Notice | null, NoticeForged> {
  if (!(yield* isSigned(secret, headers.get("x-razorpay-signature") ?? "", body)))
    return yield* new NoticeForged({ message: "The signature is not Razorpay's." });
  const event = Option.getOrNull(decodeEvent(body));
  if (!event) return null;
  const { order, payment, refund, dispute } = event.payload;
  // A refund's and a dispute's message has the payment in it too.
  const change = refund ?? dispute;
  if (change) {
    const { notes = {}, payment_id: reference } = change.entity;
    const { pakshi_refund: id } = ourNotes(notes);
    return id === undefined ? { about: "payment", reference } : { about: "refund", id };
  }
  const notes = {
    ...ourNotes(payment?.entity.notes ?? {}),
    ...ourNotes(order?.entity.notes ?? {}),
  };
  if (notes.pakshi_checkout !== undefined) return { about: "checkout", id: notes.pakshi_checkout };
  if (notes.pakshi_charge !== undefined) return { about: "charge", id: notes.pakshi_charge };
  return null;
});
