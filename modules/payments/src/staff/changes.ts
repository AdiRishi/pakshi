import { Call, Refusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { nameFor } from "../books/names.ts";
import type { StaffInput } from "../contract/staff.ts";
import { actAt } from "../jobs.ts";
import { startRefund } from "../refunding/refund.ts";
import { cancelRenewal } from "../renewing/cancel.ts";

const byWhom = Effect.map(Call, ({ staff }) => staff?.name ?? "A colleague");

export const refundByStaff = Effect.fnUntraced(function* ({
  payment,
  amount,
  keep,
  once,
}: StaffInput<"money.refund">) {
  const found = yield* (yield* Books).payments.one(payment);
  if (!found)
    return yield* new Refusal({ code: "not_found", message: "There is no such payment." });
  // Staff can refund what an extension sold too.
  const call = yield* Call;
  yield* startRefund({
    target: { payment },
    amount: amount && { minor: amount.$money[0], currency: amount.$money[1] },
    keep,
    once: `staff:${once}`,
    why: `${yield* byWhom} gave it back in Studio.`,
  }).pipe(Effect.provideService(Call, { ...call, extension: found.extension }));
  return null;
});

export const cancelByStaff = Effect.fnUntraced(function* ({ id }: StaffInput<"money.cancel">) {
  yield* cancelRenewal(id, `${yield* byWhom} stopped it in Studio.`);
  return null;
});

export const markSolved = Effect.fnUntraced(function* ({ about }: StaffInput<"money.solved">) {
  const { save, solved } = yield* Books;
  yield* save(together(yield* solved(about)));
  return null;
});

const openRefund = Effect.fnUntraced(function* (id: string) {
  const refund = yield* (yield* Books).refunds.one(id);
  if (!refund || refund.state === "done")
    return yield* new Refusal({
      code: "condition",
      message: refund ? "This money went back already." : "There is no such refund.",
    });
  return refund;
});

export const refundIsDone = (input: StaffInput<"money.refund_is_done">) =>
  again(
    Effect.gen(function* () {
      const { save, refunds, solved, note } = yield* Books;
      const refund = yield* openRefund(input.refund);
      const doneAt = yield* Clock.currentTimeMillis;
      yield* save(
        together(
          refunds.change(refund, { state: "done", doneAt, lookAt: null }),
          yield* solved(`refund:${refund.id}`),
          yield* note({ payment: refund.source }, `${yield* byWhom} gave the money back by hand.`),
        ),
      );
      return null;
    }),
  );

export const refundAgain = (input: StaffInput<"money.refund_again">) =>
  again(
    Effect.gen(function* () {
      const { save, refunds } = yield* Books;
      const refund = yield* openRefund(input.refund);
      const { id, attemptId, tries } = refund;
      yield* save(
        together(
          refunds.change(refund, {
            state: "asked",
            lookAt: yield* Clock.currentTimeMillis,
            // Only a try that surely failed gets a new name, so that nothing goes back twice.
            ...(refund.state === "failed" && {
              name: yield* nameFor("refund", attemptId, id, "again", tries),
            }),
          }),
          yield* actAt("refund", id),
        ),
      );
      return null;
    }),
  );
