import type { Refund, RefundStanding, TakenBack } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { type RazorpayApi, refused } from "./api.ts";
import { ours, theirs } from "./currencies.ts";
import * as objects from "./objects.ts";

function standingOf({
  status,
  amount,
  currency,
  created_at,
}: typeof objects.Refund.Type): RefundStanding {
  if (status === "processed")
    return { state: "done", amount: ours(amount, currency), at: new Date(created_at * 1000) };
  if (status === "failed")
    return {
      state: "failed",
      reason: {
        because: "refund_returned",
        said: "Many banks refuse it six months after the payment.",
      },
    };
  return { state: "processing" };
}

/** Razorpay deducts a dispute when it is lost, and for some banks when it starts. */
const deducted = ({ status, amount, amount_deducted }: typeof objects.Dispute.Type) => {
  if (status === "won" || status === "closed") return 0;
  return amount_deducted || (status === "lost" ? amount : 0);
};

export function refunds(api: RazorpayApi) {
  const refundsOf = (payment: string) =>
    api
      .get(`payments/${payment}/refunds`, objects.Refunds, { count: 100 })
      .pipe(Effect.map(({ items }) => items));
  const ourName = ({ notes }: typeof objects.Refund.Type) => objects.ourNotes(notes).pakshi_refund;

  const look = Effect.fn("Razorpay.lookRefund")(function* ({ id, payment }: Refund) {
    const found = (yield* refundsOf(payment)).find((one) => ourName(one) === id);
    return found ? standingOf(found) : null;
  });

  /** Razorpay can't look for the disputes of one payment, so this reads all since it was made. */
  const disputesOf = Effect.fnUntraced(function* (payment: string) {
    const { created_at: from } = yield* api.get(`payments/${payment}`, objects.Payment);
    const all = yield* Stream.paginate(0, (skip) =>
      api
        .get("disputes", objects.Disputes, { from, count: 100, skip })
        .pipe(
          Effect.map(
            ({ items = [], has_more }) =>
              [items, has_more ? Option.some(skip + 100) : Option.none()] as const,
          ),
        ),
    ).pipe(Stream.runCollect);
    return all.filter((one) => one.payment_id === payment);
  });

  return {
    refund: Effect.fn("Razorpay.refund")(function* (refund: Refund) {
      const { id, payment, amount } = refund;
      const earlier = yield* look(refund);
      if (earlier) return earlier;
      return yield* api
        .post(
          `payments/${payment}/refund`,
          objects.Refund,
          { amount: theirs(amount), speed: "normal", receipt: id, notes: { pakshi_refund: id } },
          // At least 10 characters: https://razorpay.com/docs/api/refunds/create-normal#idempotency
          { "X-Refund-Idempotency": `pakshi-refund-${id}` },
        )
        .pipe(
          Effect.map(standingOf),
          Effect.catchTag(
            "RazorpayDeclined",
            // It can be refused because a question at the same time was faster.
            Effect.fnUntraced(function* (declined) {
              return (yield* look(refund)) ?? (yield* refused(declined));
            }),
          ),
        );
    }),
    lookRefund: look,
    takenBack: Effect.fn("Razorpay.takenBack")(function* (payment: string) {
      const [sentBack, disputes] = yield* Effect.all([refundsOf(payment), disputesOf(payment)], {
        concurrency: "unbounded",
      });
      const processed = sentBack.filter(({ status }) => status === "processed");
      const taken = disputes.filter(
        (dispute) =>
          (deducted(dispute) > 0 || dispute.status === "won") &&
          // Razorpay can write a lost dispute down as a refund too, and it took the money once:
          // https://razorpay.com/docs/payments/refunds/auto-refunds#identify-auto-refunds
          !processed.some(
            (refund) =>
              ourName(refund) === undefined &&
              refund.amount === deducted(dispute) &&
              refund.created_at >= dispute.created_at,
          ),
      );
      const entry = (
        id: string,
        why: TakenBack["why"],
        units: number,
        { currency, created_at }: { readonly currency: string; readonly created_at: number },
        decided: TakenBack["decided"] = null,
      ): TakenBack => ({
        id,
        why,
        decided,
        amount: ours(units, currency),
        at: new Date(created_at * 1000),
      });
      return [
        ...processed.map((one) => entry(ourName(one) ?? one.id, "refund", one.amount, one)),
        ...taken.map((one) => {
          const { id, status, amount } = one;
          const isDecided = status === "won" || status === "lost";
          return entry(id, "dispute", deducted(one) || amount, one, isDecided ? status : null);
        }),
      ];
    }),
  };
}
