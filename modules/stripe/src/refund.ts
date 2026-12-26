import type { Refund, RefundStanding, TakenBack } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { refused, type StripeApi } from "./api.ts";
import { ours, theirs } from "./currencies.ts";
import * as objects from "./objects.ts";

function standingOf({
  status,
  amount,
  currency,
  created,
  failure_reason,
}: typeof objects.Refund.Type): RefundStanding {
  if (status === "succeeded")
    return {
      state: "done",
      amount: ours(amount, currency.toUpperCase()),
      at: new Date(created * 1000),
    };
  if (status === "failed" || status === "canceled")
    return {
      state: "failed",
      reason: { because: "refund_returned", said: failure_reason ?? status },
    };
  return { state: "processing" };
}

/**
 * Stripe takes the money when a dispute starts and gives it back if it is won. The bank's question
 * before a dispute, `warning_`, takes nothing. https://docs.stripe.com/api/disputes/object
 */
const tookMoney = ({ status }: typeof objects.Dispute.Type) =>
  status !== "prevented" && !status.startsWith("warning_");

export function refunds(api: StripeApi) {
  const refundsOf = (payment: string) =>
    api.list("refunds", objects.Refund, { payment_intent: payment });

  const look = Effect.fn("Stripe.lookRefund")(function* ({ id, payment }: Refund) {
    const found = yield* refundsOf(payment).pipe(
      Stream.filter(({ metadata }) => metadata?.["pakshi_refund"] === id),
      Stream.runHead,
    );
    return Option.isNone(found) ? null : standingOf(found.value);
  });

  return {
    refund: Effect.fn("Stripe.refund")(function* (refund: Refund) {
      // Stripe may forget the name of a question after a day, and would then refund again.
      const earlier = yield* look(refund);
      if (earlier) return earlier;
      return yield* api
        .post(
          "refunds",
          objects.Refund,
          {
            payment_intent: refund.payment,
            amount: theirs(refund.amount),
            metadata: { pakshi_refund: refund.id },
          },
          `pakshi-refund-${refund.id}`,
        )
        .pipe(
          Effect.map(standingOf),
          Effect.catchTag("StripeDeclined", (declined) => Effect.fail(refused(declined))),
        );
    }),
    lookRefund: look,
    takenBack: Effect.fn("Stripe.takenBack")(function* (payment: string) {
      const [sentBack, disputes] = yield* Effect.all(
        [
          Stream.runCollect(refundsOf(payment)),
          Stream.runCollect(api.list("disputes", objects.Dispute, { payment_intent: payment })),
        ],
        { concurrency: "unbounded" },
      );
      const taken = (
        id: string,
        why: TakenBack["why"],
        { amount, currency, created }: { amount: number; currency: string; created: number },
        decided: TakenBack["decided"] = null,
      ): TakenBack => ({
        id,
        why,
        decided,
        amount: ours(amount, currency.toUpperCase()),
        at: new Date(created * 1000),
      });
      return [
        ...sentBack
          .filter(({ status }) => status === "succeeded")
          .map((refund) =>
            taken(refund.metadata?.["pakshi_refund"] ?? refund.id, "refund", refund),
          ),
        ...disputes.filter(tookMoney).map((dispute) => {
          const { id, status } = dispute;
          return taken(
            id,
            "dispute",
            dispute,
            status === "won" || status === "lost" ? status : null,
          );
        }),
      ];
    }),
  };
}
