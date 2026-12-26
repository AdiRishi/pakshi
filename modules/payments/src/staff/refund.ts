import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Call, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { nameFor } from "../books/names.ts";
import type { money } from "../contract/staff.ts";
import { doAt, sendRefundJob } from "../jobs.ts";
import { Providers } from "../providers.ts";
import { askFirst } from "../refunding/ask-first.ts";
import { decideTaken } from "../refunding/decide.ts";
import { readFacts } from "../refunding/facts.ts";
import { noLongerInDoubt, refundAlert } from "../refunding/link.ts";
import { startRefund, stateOf } from "../refunding/refund.ts";
import { compareTakenBack } from "../refunding/taken-back.ts";
import { totalOf } from "../rules/money.ts";
import { planReturn } from "../rules/returns.ts";
import { forStaff } from "../texts/staff/index.ts";
import { openAlerts } from "./alerts.ts";
import { staffName } from "./lines.ts";
import { missing } from "./payments.ts";

/** What can go back, and what would end with it. The rules answer it as they answer a refund. */
export const prepareRefund = Effect.fnUntraced(function* ({
  payment: id,
}: InputOf<typeof money, "prepare_refund">) {
  const payment = yield* (yield* Books).payments.one(id);
  if (!payment) return yield* missing();
  yield* askFirst(yield* readFacts({ payment }));
  const facts = yield* readFacts({ payment });
  const { currency, opens, subscriptionId, accountId } = payment;
  const money = (minorUnits: number) => wireMoney(minorUnits, currency);
  const leftOf = (one: string) =>
    totalOf(facts.payments.find((other) => other.id === one)?.holdings ?? []);
  const everything = { target: { payment: id }, amount: null, currency: null, keep: false };
  const all = planReturn({ ...everything, anyway: true }, facts);
  if ("refused" in all) return yield* Effect.die(new Error(`Nothing refuses it: ${all.refused}`));
  // What was paid by itself for the same thing doesn't go back unless staff write that amount.
  const isUsual = !("refused" in planReturn({ ...everything, anyway: false }, facts));

  const isOver = payment.cancelledAt !== null;
  const ownOpens = subscriptionId === null && accountId !== null && !isOver ? opens : null;
  const memberships = all.ends.flatMap((one) => facts.rows.subscriptions.get(one)?.title ?? []);
  const order = payment.goods !== null && !isOver ? payment.title : null;
  const canCancel =
    all.removes.length > 0 || memberships.length > 0 || ownOpens !== null || order !== null;
  const others = Map.groupBy(all.parts, (part) => part.payment);
  others.delete(id);
  return {
    left: money(leftOf(id)),
    cancels: canCancel
      ? {
          records: all.removes,
          order,
          memberships,
          opens: ownOpens,
          most: money(totalOf(all.parts)),
          others: [...others].map(([other, parts]) => ({
            title: facts.rows.payments.get(other)?.title ?? "",
            amount: money(totalOf(parts)),
          })),
          usual: money(isUsual ? totalOf(all.parts) : leftOf(id)),
        }
      : null,
    byHandAt: yield* byHandAt(payment.paidBy),
    seen: yield* stateOf(facts),
  };
});

/** The provider that Pakshi can't give this back with. Keys that don't work now may do so soon. */
const byHandAt = Effect.fnUntraced(function* (paidBy: string | null) {
  const attempt = yield* (yield* Books).attempts.one(paidBy);
  if (!attempt) return null;
  const { about, get } = yield* Providers;
  if (!(yield* about(attempt.provider))) return attempt.provider;
  const provider = yield* Effect.option(get(attempt.provider));
  if (provider._tag === "None") return null;
  const { name, refunds, account } = provider.value;
  return refunds && account === attempt.account ? null : name;
});

export const refundByStaff = Effect.fnUntraced(function* ({
  payment,
  amount,
  keep,
  seen,
  once,
}: InputOf<typeof money, "refund">) {
  const found = yield* (yield* Books).payments.one(payment);
  if (!found) return yield* missing();
  // Staff can refund what an extension sold too.
  const call = yield* Call;
  const [minorUnits, currency] = amount.$money;
  yield* startRefund({
    target: { payment },
    amount: { minorUnits, currency },
    keep,
    once: `staff:${once}`,
    cause: { _tag: "staff", name: yield* staffName },
    seen,
  }).pipe(Effect.provideService(Call, { ...call, extension: found.extension }));
  yield* decideTaken(payment);
});

const openRefund = Effect.fnUntraced(function* (id: string) {
  const refund = yield* (yield* Books).refunds.one(id);
  if (!refund) return yield* missing();
  if (refund.state === "done")
    return yield* staffRefusal("condition", forStaff.said("refund.done"));
  return refund;
});

export const refundIsDone = (input: InputOf<typeof money, "refund_is_done">) =>
  again(
    Effect.gen(function* () {
      const { save, refunds, solved, note, attempts } = yield* Books;
      const { attemptId } = yield* openRefund(input.refund);
      const attempt = yield* attempts.one(attemptId);
      // If they gave it back in the provider's dashboard, that is where the books have it from.
      if (attempt)
        yield* compareTakenBack(attempt, input.refund).pipe(
          Effect.catchTag("ProviderUnclear", () => Effect.void),
        );
      const refund = yield* refunds.one(input.refund);
      if (!refund || refund.state === "done") return null;
      const doneAt = yield* Clock.currentTimeMillis;
      yield* save(
        together(
          refunds.change(refund, {
            state: "done",
            // No provider knows this name, so nothing that it says can make the refund owed again.
            name: yield* nameFor("refund", refund.attemptId, refund.id, "by_hand"),
            doneAt,
            lookAt: null,
            countsAt: refund.countsAt ?? doneAt,
          }),
          yield* solved(refundAlert(refund.id)),
          yield* note(
            { payment: refund.source },
            { _tag: "given_by_hand", staff: yield* staffName },
          ),
        ),
      );
    }),
  );

export const refundAgain = (input: InputOf<typeof money, "refund_again">) =>
  again(
    Effect.gen(function* () {
      const { save, refunds } = yield* Books;
      const refund = yield* openRefund(input.refund);
      yield* save(
        together(
          refunds.change(refund, { state: "asked", lookAt: yield* Clock.currentTimeMillis }),
          yield* doAt(sendRefundJob, refund.id),
        ),
      );
    }),
  );

/** What the provider gave back counts for the marked refund, and the other one is owed again. */
export const refundWasMarked = ({ about }: InputOf<typeof money, "refund_was_marked">) =>
  again(
    Effect.gen(function* () {
      const { sql, save, changedIf, refunds, note } = yield* Books;
      const [found] = yield* openAlerts(1, sql`a.about = ${about}`);
      if (found?.alert?._tag !== "which_refund")
        return yield* staffRefusal("condition", forStaff.said("refund.answered"));
      const { amount, provider, ...ids } = found.alert;
      const taken = yield* refunds.one(ids.taken);
      const marked = yield* refunds.one(ids.marked.refund);
      const owed = yield* refunds.one(ids.owed.refund);
      if (!taken || !marked || !owed) return yield* missing();
      const took = [{ payment: marked.paymentId, amount: amount.minorUnits, refund: marked.id }];
      yield* save(
        together(
          {
            checks: [
              changedIf(sql`SELECT 1 FROM payments_attention
                WHERE about = ${about} AND solved_at IS NOT NULL`),
            ],
            writes: [],
          },
          // The bookkeeper may have a file with the marked one, so it stays on that day.
          refunds.change(taken, { took, countsAt: marked.countsAt }),
          refunds.change(marked, { countsAt: null }),
          refunds.change(owed, { state: "asked", lookAt: yield* Clock.currentTimeMillis }),
          yield* doAt(sendRefundJob, owed.id),
          yield* noLongerInDoubt(marked.id),
          yield* note(
            { payment: found.payment },
            { _tag: "was_marked", staff: yield* staffName, amount, provider },
          ),
        ),
      );
    }),
  );
