import {
  ProviderUnclear,
  type Refund,
  type RefundStanding,
  type TakenBack,
} from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { allPages, pageSize, type RazorpayApi, refused } from "./api.ts";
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

const ourName = ({ notes }: typeof objects.Refund.Type) => objects.ourNotes(notes).pakshi_refund;

/** Razorpay can't look for the disputes of one payment, so this reads all since it was made. */
const disputesOf = Effect.fnUntraced(function* (api: RazorpayApi, payment: string) {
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

const entry = (
  id: string,
  why: TakenBack["why"],
  units: number,
  { currency, created_at }: typeof objects.Refund.Type | typeof objects.Dispute.Type,
  decided: TakenBack["decided"] = null,
): TakenBack => ({
  id,
  why,
  decided,
  amount: ours(units, currency),
  at: new Date(created_at * 1000),
});

const differentPayment = () =>
  new ProviderUnclear({
    message: "Razorpay returned a refund of another payment.",
    keyRefused: false,
  });

const refundsOf = (api: RazorpayApi, payment: string) =>
  allPages((skip) =>
    api.get(`payments/${payment}/refunds`, objects.Refunds, { count: pageSize, skip }).pipe(
      Effect.map(({ items }) => items),
      Effect.filterOrFail(
        (items) => items.every((refund) => refund.payment_id === payment),
        differentPayment,
      ),
    ),
  );

export function refunds(api: RazorpayApi) {
  const look = Effect.fn("Razorpay.lookRefund")(function* ({ id, payment }: Refund) {
    const found = (yield* refundsOf(api, payment)).find((one) => ourName(one) === id);
    return found ? standingOf(found) : null;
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
          Effect.filterOrFail((one) => one.payment_id === payment, differentPayment),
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
      const [sentBack, disputes] = yield* Effect.all(
        [refundsOf(api, payment), disputesOf(api, payment)],
        { concurrency: "unbounded" },
      );
      const processed = sentBack.filter(({ status }) => status === "processed");
      const taken: TakenBack[] = [];
      for (const dispute of disputes) {
        const { id, status, amount, currency, amount_deducted, base_currency } = dispute;
        if (status === "won") {
          taken.push(entry(id, "dispute", amount, dispute, "won"));
          continue;
        }
        const lost = status === "lost";
        if (status === "closed" || (!lost && !amount_deducted)) continue;

        // Razorpay debits the merchant in base_currency, even when the buyer paid in another currency.
        const units = base_currency === currency && amount_deducted ? amount_deducted : amount;
        const deduction = dispute.lifecycle?.findLast(
          (event) => event.change.new.deduction_source_id,
        )?.change.new;
        if (lost && deduction?.deduction_source_type !== "dispute_journal") {
          // A lost dispute can also appear as a refund. Keep the ID of the original debit.
          // https://razorpay.com/docs/payments/refunds/auto-refunds
          const source = deduction?.deduction_source_id;
          const duplicate = processed.findIndex(
            (refund) =>
              refund.currency === currency &&
              refund.amount === units &&
              (source
                ? refund.id === source || refund.id === `rfnd_${source}`
                : !refund.receipt &&
                  ourName(refund) === undefined &&
                  refund.created_at >= dispute.created_at),
          );
          if (duplicate !== -1) processed.splice(duplicate, 1);
        }
        taken.push(entry(id, "dispute", units, dispute, lost ? "lost" : null));
      }
      return [
        ...processed.map((one) => entry(ourName(one) ?? one.id, "refund", one.amount, one)),
        ...taken,
      ];
    }),
  };
}
