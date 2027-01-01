import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Call, isOneOf, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { manualRefundName } from "../books/names.ts";
import { sharesOrder } from "../books/order.ts";
import type { Attempt, Refund } from "../books/rows.ts";
import type { Alert } from "../books/story.ts";
import type { money } from "../contract/staff.ts";
import { doAt, sendRefundJob } from "../jobs.ts";
import { paymentLinks } from "../reading/links.ts";
import { announceRefund } from "../receipts/announce.ts";
import { savedRefund } from "../refunding/approval.ts";
import { askFirst, refundRoute } from "../refunding/ask-first.ts";
import { pausePlans, takenAlert } from "../refunding/decide.ts";
import { readFacts } from "../refunding/facts.ts";
import { noLongerInDoubt, refundAlert } from "../refunding/link.ts";
import { holdRestored, lastRefundRetry, refundOutcome, sumOf } from "../refunding/outcome.ts";
import { checkLeft, leftOf, startRefund, stateOf } from "../refunding/refund.ts";
import { checkRefund } from "../refunding/send.ts";
import { compareTakenBack } from "../refunding/taken-back.ts";
import { confirmDashboard } from "../refunding/transfers.ts";
import { wayOf } from "../rules/by-hand.ts";
import { totalOf } from "../rules/money.ts";
import { planReturn } from "../rules/returns.ts";
import { tellOrder } from "../settling/order-changed.ts";
import { settle } from "../settling/settle.ts";
import { forStaff } from "../texts/staff/index.ts";
import { openAlerts } from "./alerts.ts";
import { staffName } from "./lines.ts";
import { missing, paymentOf } from "./payments.ts";

const nameOnce = (once: string) => `staff:${once}`;

/** What can go back, and what would end with it. The rules answer it as they answer a refund. */
export const prepareRefund = Effect.fnUntraced(function* ({
  payment: id,
  once,
  left,
}: InputOf<typeof money, "prepare_refund">) {
  const { payments } = yield* Books;
  const payment = yield* payments.one(id);
  if (!payment) return yield* missing();
  yield* askFirst(yield* readFacts({ payment }));
  const facts = yield* readFacts({ payment });
  const given = once === undefined ? null : yield* savedRefund(id, nameOnce(once));
  // Whoever hears of their own refund doesn't have to know what is left.
  if (!given) yield* checkLeft(leftOf(facts, id), left ?? undefined, payment.currency);
  const { currency, opens, subscriptionId, accountId } = payment;
  const money = (minorUnits: number) => wireMoney(minorUnits, currency);
  const everything = { target: { payment: id }, amount: null, currency: null, keep: false };
  const all = planReturn({ ...everything, anyway: true }, facts);
  if ("refused" in all) return yield* Effect.die(new Error(`Nothing refuses it: ${all.refused}`));
  // What was paid by itself for the same thing doesn't go back unless staff write that amount.
  const isUsual = !("refused" in planReturn({ ...everything, anyway: false }, facts));

  const isOver = payment.cancelledAt !== null;
  const ownOpens = subscriptionId === null && accountId !== null && !isOver ? opens : null;
  const memberships = all.ends.flatMap((one) => facts.rows.subscriptions.get(one)?.title ?? []);
  const order =
    payment.goods !== null && !isOver && !(yield* sharesOrder(payment)) ? payment.title : null;
  const links = yield* paymentLinks([{ record: null, opens: ownOpens }], all.removes);
  const canCancel =
    all.removes.length > 0 || memberships.length > 0 || ownOpens !== null || order !== null;
  const paidWith = yield* (yield* Books).attempts.one(payment.paidBy);
  const others = Map.groupBy(all.parts, (part) => part.payment);
  others.delete(id);
  return {
    given: given?.amount ? wireMoney(given.amount.minorUnits, given.amount.currency) : null,
    left: money(leftOf(facts, id)),
    cancels: canCancel
      ? {
          records: all.removes.filter(links.visible),
          order,
          memberships,
          opens: links.opens(ownOpens),
          most: money(totalOf(all.parts)),
          others: [...others].map(([other, parts]) => ({
            title: facts.rows.payments.get(other)?.title ?? "",
            amount: money(totalOf(parts)),
          })),
          usual: money(isUsual ? totalOf(all.parts) : leftOf(facts, id)),
        }
      : null,
    byHandAt: yield* byHandAt(paidWith),
    wasByHand: paidWith !== null && wayOf(paidWith) !== null,
    seen: yield* stateOf(facts),
  };
});

/** The provider that Pakshi can't give this back with. Keys that don't work now may do so soon. */
const byHandAt = Effect.fnUntraced(function* (attempt: Attempt | null) {
  if (!attempt || wayOf(attempt)) return null;
  const route = yield* refundRoute(attempt).pipe(
    Effect.catchTag("ProviderUnclear", () => Effect.succeed(null)),
  );
  return route && "manual" in route ? route.manual : null;
});

export const refundByStaff = Effect.fnUntraced(function* ({
  payment,
  amount,
  keep,
  left,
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
    once: nameOnce(once),
    cause: { _tag: "staff", name: yield* staffName },
    seen,
    left,
  }).pipe(Effect.provideService(Call, { ...call, extension: found.extension }));
});

/** Nobody pays it any more, so whatever has arrived for it goes back. */
export const giveBackUncounted = Effect.fnUntraced(function* ({
  payment: id,
}: InputOf<typeof money, "give_back">) {
  const { sql, payments, attempts, watched } = yield* Books;
  const payment = yield* payments.one(id);
  if (!payment) return yield* missing();
  const alerts = yield* openAlerts(50, sql`a.payment_id = ${id}`);
  if (!alerts.some(({ alert }) => alert?._tag === "uncounted"))
    return yield* staffRefusal("condition", forStaff.said("refund.counted"));
  // Of one that is paid, only what came a second time goes back.
  if (payment.state !== "paid") {
    const call = yield* Call;
    yield* startRefund({
      target: { payment: id },
      amount: null,
      keep: false,
      once: null,
      cause: { _tag: "staff", name: yield* staffName },
    }).pipe(Effect.provideService(Call, { ...call, extension: payment.extension }));
  }
  for (const attempt of yield* attempts.find(sql`payment_id = ${id} AND ${watched}`))
    yield* settle(attempt.id);
});

const openRefund = Effect.fnUntraced(function* (id: string) {
  const refund = yield* (yield* Books).refunds.one(id);
  if (!refund) return yield* missing();
  if (refund.state === "done")
    return yield* staffRefusal(
      "condition",
      forStaff.said(refund.countsAt === null ? "refund.changed" : "refund.done"),
    );
  return refund;
});

export const refundIsDone = Effect.fnUntraced(function* ({
  refund,
}: InputOf<typeof money, "refund_is_done">) {
  const { attemptId } = yield* openRefund(refund);
  const attempt = yield* (yield* Books).attempts.one(attemptId);
  // If they gave it back in the provider's dashboard, that is where the books have it from.
  if (attempt)
    yield* compareTakenBack(attempt, refund).pipe(
      Effect.catchTag("ProviderUnclear", () => Effect.void),
    );
  yield* transaction(markDone(refund));
});

const markDone = Effect.fnUntraced(function* (id: string) {
  const { refunds, solved, note } = yield* Books;
  const refund = yield* refunds.one(id);
  if (!refund) return;
  if (refund.state === "done") {
    if (refund.countsAt === null && (yield* refunds.restored(refund)))
      return yield* staffRefusal("condition", forStaff.said("refund.changed"));
    return;
  }
  const doneAt = yield* Clock.currentTimeMillis;
  yield* refunds.update(id, {
    state: "done",
    // No provider knows this name, so nothing that it says can make the refund owed again.
    name: yield* manualRefundName(refund.attemptId, id),
    doneAt,
    lookAt: null,
    countsAt: refund.countsAt ?? doneAt,
  });
  yield* solved(refundAlert(id));
  yield* note({ payment: refund.source }, { _tag: "given_by_hand", staff: yield* staffName });
});

const sendAgain = Effect.fnUntraced(function* (refund: Refund) {
  const { id, state, failures } = refund;
  if (failures > lastRefundRetry)
    return yield* staffRefusal("condition", forStaff.said("alert.retry.by_hand"));
  const { refunds, sql } = yield* Books;
  const [held] =
    state === "by_hand"
      ? yield* sql`SELECT 1 FROM payments_attention
          WHERE about = ${refundAlert(id)} AND solved_at IS NULL AND alert ->> 'lostRequest' = 1`
      : [];
  if (held || (yield* refunds.restored(refund)))
    return yield* staffRefusal(
      "condition",
      forStaff.said("alert.refund_restored", { amount: sumOf(refund) }),
    );
  yield* refunds.update(id, {
    state: state === "processing" ? state : "asked",
    lookAt: yield* Clock.currentTimeMillis,
  });
  yield* doAt(sendRefundJob, id);
});

export const refundAgain = Effect.fnUntraced(function* (
  input: InputOf<typeof money, "refund_again">,
) {
  const refund = yield* openRefund(input.refund);
  yield* sendAgain(refund);
});

export const refundOutcomes = Effect.fnUntraced(function* (payments: readonly string[]) {
  const { sql, refunds } = yield* Books;
  const rows = yield* refunds.find(isOneOf(sql, "source", payments));
  const byRequest = Map.groupBy(rows, (row) => row.request);
  return (request: string) =>
    (byRequest.get(request) ?? []).map((row) => {
      const state = refundOutcome[row.state];
      return {
        payment: row.source,
        refund: row.id,
        amount: wireMoney(row.amount, row.currency),
        state,
        nextCheckAt: state === "confirmed" ? null : row.lookAt,
      };
    });
});

export const refundActions = Effect.fnUntraced(function* (id: string) {
  const row = yield* (yield* Books).refunds.one(id);
  if (!row) return null;
  return {
    request: row.request,
    payment: row.source,
    check: checkRefund(row),
    retry: refundOutcome[row.state] === "refused" ? refundAgain({ refund: id }) : null,
  };
});

const resolveTransfer = Effect.fnUntraced(function* (
  alert: Extract<Alert, { _tag: "refund_match" }>,
  match: NonNullable<InputOf<typeof money, "refund_was_marked">["match"]>,
) {
  const { refunds, holdings, payments, note, alertStaff } = yield* Books;
  const original = yield* refunds.one(alert.requested);
  if (!original) return yield* missing();
  const transfer = yield* refunds.named(original.attemptId, alert.taken);
  if (!transfer) return yield* missing();
  const { source, amount, took, cause } = transfer;
  const about = { payment: source };
  yield* note(about, {
    _tag: "checked_transfer",
    staff: yield* staffName,
    taken: transfer.name,
    same: match === "same",
  });
  if (match === "same") {
    for (const part of took) yield* holdings.add(part.payment, source, part.amount);
    yield* refunds.update(transfer.id, {
      took: [{ payment: original.paymentId, amount, refund: original.id }],
    });
    yield* confirmDashboard(source, transfer.name);
    return;
  }

  const payment = yield* paymentOf(source);
  const total = totalOf(took);
  yield* payments.addRefunded(source, total);
  if (original.doneAt === null) yield* holdRestored(original);
  else {
    yield* refunds.update(original.id, { countsAt: original.doneAt });
    yield* refunds.update(transfer.id, { countsAt: transfer.createdAt });
  }
  yield* alertStaff(takenAlert(transfer.id), about, {
    _tag: "taken_back",
    cause,
    pauses: yield* pausePlans(source),
    beyond: total < amount,
  });
  if (total > 0) yield* announceRefund(transfer.id, source, { amount: total });
  yield* tellOrder(payment.goods);
});

/** Matches one provider return to the refund staff identified. */
export const refundWasMarked = Effect.fnUntraced(function* ({
  about,
  match,
}: InputOf<typeof money, "refund_was_marked">) {
  const { sql, refunds, note, solved } = yield* Books;
  const [found] = yield* openAlerts(1, sql`a.about = ${about}`);
  if (match && found?.alert?._tag === "refund_match") {
    yield* resolveTransfer(found.alert, match);
    yield* solved(about);
    return;
  }
  if (match || found?.alert?._tag !== "which_refund")
    return yield* staffRefusal("condition", forStaff.said("refund.answered"));
  const { amount, provider, ...ids } = found.alert;
  const marked = yield* refunds.one(ids.marked.refund);
  const owed = yield* refunds.one(ids.owed.refund);
  if (!marked || !owed) return yield* missing();
  const taken = yield* refunds.named(marked.attemptId, ids.taken);
  if (!taken) return yield* missing();
  const took = [{ payment: marked.paymentId, amount: amount.minorUnits, refund: marked.id }];
  // The bookkeeper may have a file with the marked one, so it stays on that day.
  yield* refunds.update(taken.id, { took, countsAt: marked.countsAt ?? taken.countsAt });
  yield* refunds.update(marked.id, { countsAt: null });
  if (found.restored) yield* holdRestored(owed);
  else yield* sendAgain(owed);
  yield* noLongerInDoubt(marked.id);
  yield* note(
    { payment: found.payment },
    ids.held
      ? { _tag: "checked_transfer", staff: yield* staffName, taken: taken.name, same: true }
      : { _tag: "was_marked", staff: yield* staffName, amount, provider },
  );
});
