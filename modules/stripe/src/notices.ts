import { type Notice, NoticeForged } from "@repo/payments/provider";
import { isSigned } from "@repo/payments/provider-tools";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

import { decodeEvent } from "./objects.ts";

/** What the webhook endpoint must send. */
export const noticeEvents = [
  "checkout.session.completed",
  "checkout.session.expired",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.payment_action_required",
  "payment_intent.succeeded",
  "payment_intent.payment_failed",
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
] as const;

/** Stripe's own libraries allow this many seconds: https://docs.stripe.com/webhooks#replay-attacks */
const tolerance = 5 * 60;

const forged = (message: string) => new NoticeForged({ message });

export const readNotice = Effect.fnUntraced(function* (
  secret: Redacted.Redacted | null,
  { headers, body }: { readonly headers: Headers; readonly body: string },
): Effect.fn.Return<Notice | null, NoticeForged> {
  if (!secret) return yield* forged("Pakshi has no webhook at Stripe yet.");
  // While a secret changes, Stripe signs with both, so there can be several.
  const parts = (headers.get("stripe-signature") ?? "")
    .split(",")
    .map((part) => part.trim().split("="));
  const time = parts.find(([name]) => name === "t")?.[1] ?? "";
  const signatures = parts.flatMap(([name, value]) => (name === "v1" && value ? [value] : []));
  const checks = yield* Effect.forEach(signatures, (one) =>
    isSigned(secret, one, `${time}.${body}`),
  );
  if (!checks.includes(true)) return yield* forged("The signature is not Stripe's.");
  const now = (yield* Clock.currentTimeMillis) / 1000;
  if (Math.abs(now - Number(time)) > tolerance)
    return yield* forged("The message is too old, so somebody may have sent it again.");

  const event = Option.getOrNull(decodeEvent(body));
  if (!event) return null;
  const { metadata, parent, payment_intent: reference } = event.data.object;
  const id =
    metadata?.["pakshi_checkout"] ??
    metadata?.["pakshi_charge"] ??
    metadata?.["pakshi_refund"] ??
    metadata?.["pakshi_subscription"] ??
    parent?.subscription_details?.metadata?.["pakshi_subscription"];
  if (id !== undefined) return { id };
  return reference ? { reference } : null;
});
