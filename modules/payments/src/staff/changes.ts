import { Call, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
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
  const books = yield* Books;
  const found = yield* books.payment(payment);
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
  const { solved } = yield* Books;
  yield* solved(about);
  return null;
});

const openRefund = Effect.fnUntraced(function* (id: string) {
  const books = yield* Books;
  const refund = yield* books.refund(id);
  if (!refund || refund.state === "done")
    return yield* new Refusal({
      code: "condition",
      message: refund ? "This money went back already." : "There is no such refund.",
    });
  return { books, refund };
});

export const refundIsDone = (input: StaffInput<"money.refund_is_done">) =>
  again(
    Effect.gen(function* () {
      const { books, refund } = yield* openRefund(input.refund);
      yield* books.batch([
        books.refundUnchanged(refund),
        books.update("payments_refunds", refund.id, {
          state: "done",
          doneAt: books.now,
          lookAt: null,
        }),
        books.solved(`refund:${refund.id}`),
        books.note({ payment: refund.source }, `${yield* byWhom} gave the money back by hand.`),
      ]);
      return null;
    }),
  );

export const refundAgain = (input: StaffInput<"money.refund_again">) =>
  again(
    Effect.gen(function* () {
      const { books, refund } = yield* openRefund(input.refund);
      const isOver = refund.state === "failed";
      yield* books.batch([
        books.refundUnchanged(refund),
        books.update("payments_refunds", refund.id, {
          state: "asked",
          lookAt: books.now,
          // Only a try that surely failed gets a new name, so that nothing goes back twice.
          ...(isOver && {
            name: yield* nameFor("refund", refund.attemptId, refund.id, "again", refund.tries),
          }),
        }),
        yield* actAt("refund", refund.id),
      ]);
      return null;
    }),
  );
