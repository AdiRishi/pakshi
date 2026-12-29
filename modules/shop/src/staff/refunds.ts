import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import {
  ask,
  Call,
  checkPerson,
  Database,
  hash,
  isOneOf,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import { Books, checkRefund, prepareRefund, refundAgain, refundOnce } from "@repo/payments";
import { orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import type { orders } from "../contract/orders.ts";
import { issueOrderCredit, issuingOrderCredit } from "../orders/invoice.ts";
import {
  creditsFor,
  showCredit,
  refundTotals,
  type Reason,
  readRefunds,
  refundPlan,
  refundsFor,
} from "../orders/refunds.ts";
import { readReturns } from "../orders/returned.ts";
import type { OrderRow } from "../orders/rows.ts";
import { forStaff } from "../texts/staff/index.ts";
import { placedOrder } from "./refuse.ts";

type Review = InputOf<typeof orders, "review_refund">;
type Plan = Effect.Success<ReturnType<typeof refundPlan>>;
type Prepared = Pick<
  Effect.Success<ReturnType<typeof prepareRefund>>,
  "seen" | "left" | "byHandAt" | "wasByHand"
>;
const canRefund = checkPerson(["payments.read", "payments.refund"]);
const changed = staffRefusal("condition", forStaff.said("order.changed"));
const repeated = staffRefusal("condition", forStaff.said("return.doneBefore"));

export const inspectionOf = Effect.fnUntraced(function* (id: string, inspection: string) {
  const { sql } = yield* Database;
  const [row] =
    yield* readReturns(sql`SELECT * FROM shop_returns WHERE order_id=${id} AND id=${inspection}
    AND revision IS NOT NULL`);
  if (row?.resolution === "cancelled")
    return yield* staffRefusal("condition", forStaff.said("return.unpaid"));
  if (!row || row.resolution !== null) return yield* changed;
  return row;
});

export const claimReturn = Effect.fnUntraced(function* (
  id: string,
  inspection: string,
  resolution: "refund" | "exchange",
) {
  const row = yield* inspectionOf(id, inspection);
  if (resolution === "exchange" && row.origin !== "buyer") return yield* changed;
  const { sql } = yield* Database;
  yield* sql`UPDATE shop_returns SET resolution=${resolution} WHERE id=${inspection}`;
  return row;
});

const prepare = Effect.fnUntraced(function* (payments: readonly string[]) {
  const checked = new Map<string, Prepared>();
  for (const payment of payments)
    checked.set(payment, yield* prepareRefund({ payment, left: null }));
  return checked;
});

const review = Effect.fnUntraced(function* (order: OrderRow, reason: Reason) {
  const plan = yield* refundPlan(order, reason);
  const checks = yield* prepare(plan.parts.map((part) => part.payment));
  const parts = [];
  for (const { payment, amount } of plan.parts) {
    const bank = checks.get(payment);
    if (!bank || bank.left.$money[0] < amount) return yield* changed;
    parts.push({
      payment,
      amount: wireMoney(amount, order.currency),
      byHandAt: bank.byHandAt,
      wasByHand: bank.wasByHand,
    });
  }
  const seen = yield* hash(
    JSON.stringify([order.id, reason, plan, parts, Array.from(checks.values(), (one) => one.seen)]),
  );
  return {
    seen,
    parts,
    amount: wireMoney(plan.amount, order.currency),
    creditAmount: wireMoney(plan.creditAmount, order.currency),
    credits: plan.notes.map((note) => showCredit(note, order.currency)),
    tax: wireMoney(plan.tax, order.currency),
    reason,
    plan,
    checks,
  };
});

const reviewOrder = Effect.fnUntraced(function* ({ id, for: target }: Review) {
  yield* canRefund;
  const order = yield* placedOrder(id);
  if (target.kind === "goodwill") {
    const [amount, currency] = target.amount.$money;
    if (currency !== order.currency) return yield* changed;
    return yield* review(order, { kind: "goodwill", payment: target.payment, amount });
  }
  const row = yield* inspectionOf(id, target.inspection);
  const { pieces } = row;
  return yield* review(order, {
    kind: "return",
    inspection: row.id,
    pieces,
    amount: pieces.reduce((sum, piece) => sum + piece.value, 0),
  });
});

export const reviewRefund = Effect.fn("orders.reviewRefund")(function* (input: Review) {
  const { seen, amount, creditAmount, credits, tax, parts } = yield* reviewOrder(input);
  return { seen, amount, creditAmount, credits, tax, parts };
});

const already = Effect.fnUntraced(function* (id: string, once: string, intent: string) {
  const { sql } = yield* Database;
  const [saved] = yield* readRefunds(sql`SELECT * FROM shop_refunds WHERE id=${once}`);
  if (!saved) return false;
  if (saved.order_id !== id || saved.intent !== intent) return yield* repeated;
  return true;
});

const reserve = Effect.fnUntraced(function* (
  order: OrderRow,
  once: string,
  intent: string,
  reason: Reason,
  plan: Plan,
  checks: ReadonlyMap<string, Prepared>,
) {
  const { id, currency } = order;
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const at = yield* Clock.currentTimeMillis;
  const parts = [];
  for (const { payment, amount, allocations } of plan.parts) {
    const bank = checks.get(payment);
    if (!bank) return yield* changed;
    const request = yield* refundOnce({
      target: { payment },
      amount: { minorUnits: amount, currency },
      keep: true,
      once: `shop:${once}`,
      seen: bank.seen,
      cause: staff ? { _tag: "staff", name: staff.name } : { _tag: "site" },
    }).pipe(Effect.provideService(issuingOrderCredit, true));
    if (!request) return yield* changed;
    parts.push({ payment, request, allocations });
  }
  const inspection = reason.kind === "goodwill" ? null : reason.inspection;
  yield* sql`INSERT INTO shop_refunds ${sql.insert({
    id: once,
    order_id: id,
    inspection,
    intent,
    at,
    by: staff?.name ?? null,
    lines: JSON.stringify(plan.lines),
    parts: JSON.stringify(parts),
  })}`;
  if (inspection) yield* sql`UPDATE shop_returns SET amount=${plan.amount} WHERE id=${inspection}`;
  for (const [position, note] of plan.notes.entries()) {
    const key = `shop:${id}:refund:${once}:${position}`;
    yield* sql`INSERT INTO shop_refund_credits ${sql.insert({
      refund: once,
      position,
      once: key,
      amount: note.amount,
      tax: note.tax,
    })}`;
    yield* issueOrderCredit(order, key, at, note.lines);
  }
});

type Checked = Effect.Success<ReturnType<typeof review>>;
const reserveChecked = Effect.fnUntraced(function* (
  id: string,
  once: string,
  intent: string,
  checked: Checked,
) {
  yield* canRefund;
  const order = yield* placedOrder(id);
  const plan = yield* refundPlan(order, checked.reason);
  if (!Equal.equals(plan, checked.plan)) return yield* changed;
  yield* reserve(order, once, intent, checked.reason, plan, checked.checks);
});

export const approveRefund = Effect.fn("orders.approveRefund")(function* (
  input: InputOf<typeof orders, "approve_refund">,
) {
  yield* canRefund;
  const { id, once, seen } = input;
  const intent = yield* hash(JSON.stringify([id, input.for, seen]));
  if (yield* already(id, once, intent)) return { id: once };
  const checked = yield* reviewOrder(input);
  yield* transaction(
    Effect.gen(function* () {
      if (yield* already(id, once, intent)) return;
      if (checked.seen !== seen) return yield* changed;
      if (input.for.kind === "return") yield* claimReturn(id, input.for.inspection, "refund");
      yield* reserveChecked(id, once, intent, checked);
    }),
  );
  return { id: once };
});

export const reviewExchangeRefund = Effect.fnUntraced(function* (
  id: string,
  inspection: string,
  amount: number,
  limits: readonly { readonly line: string; readonly value: number }[],
) {
  yield* canRefund;
  const { pieces } = yield* inspectionOf(id, inspection);
  const decreases = pieces.map((piece) => ({
    ...piece,
    value: Math.min(piece.value, limits.find((one) => one.line === piece.line)?.value ?? 0),
  }));
  return yield* review(yield* placedOrder(id), {
    kind: "exchange",
    inspection,
    pieces: decreases,
    amount,
  });
});

export const reserveExchangeRefund = Effect.fnUntraced(function* (
  id: string,
  inspection: string,
  amount: number,
  once: string,
  checked: Checked,
) {
  if (
    checked.reason.kind !== "exchange" ||
    checked.reason.inspection !== inspection ||
    checked.reason.amount !== amount
  )
    return yield* changed;
  if (yield* already(id, once, checked.seen)) return yield* repeated;
  yield* reserveChecked(id, once, checked.seen, checked);
});

export const prepareCombined = Effect.fnUntraced(function* (id: string) {
  const payments = yield* ask(orderMoney, "of", { order: id });
  return yield* prepare(
    payments.filter((p) => p.state === "paid" && !p.isMistaken && !p.isCancelled).map((p) => p.id),
  );
});

export const reserveCombined = Effect.fnUntraced(function* (
  order: OrderRow,
  once: string,
  amount: number,
  checks: ReadonlyMap<string, Prepared>,
) {
  const { sql } = yield* Database;
  const [row] = yield* readReturns(
    sql`SELECT * FROM shop_returns WHERE order_id=${order.id} AND id=${once}`,
  );
  if (!row || (yield* already(order.id, once, once))) return yield* repeated;
  const reason = { kind: "combined", inspection: once, pieces: row.pieces, amount } as const;
  yield* reserve(order, once, once, reason, yield* refundPlan(order, reason), checks);
});

export const orderRefunds = Effect.fn("orders.refunds")(function* ({
  id,
}: InputOf<typeof orders, "refunds">) {
  yield* checkPerson(["orders.read", "payments.read"]);
  const { currency } = yield* placedOrder(id);
  const rows = yield* refundsFor(id);
  const credits = yield* creditsFor([id]);
  const { sql, refunds } = yield* Books;
  const payments = rows.flatMap((row) => row.parts.map((part) => part.payment));
  const evidence = yield* refunds.find(isOneOf(sql, "source", payments));
  const byRequest = Map.groupBy(evidence, (one) => one.request);
  return rows.map((row) => {
    const { amount, creditAmount, tax } = refundTotals(
      row.parts.flatMap((part) => part.allocations),
      row.lines,
    );
    const parts = row.parts.flatMap((part) =>
      (byRequest.get(part.request) ?? []).map(
        (one) =>
          ({
            payment: one.source,
            refund: one.id,
            amount: wireMoney(one.amount, one.currency),
            state:
              one.state === "done"
                ? "confirmed"
                : one.state === "failed"
                  ? "refused"
                  : one.state === "by_hand"
                    ? "by_hand"
                    : "pending",
            nextCheckAt: one.state === "done" ? null : one.lookAt,
          }) as const,
      ),
    );
    return {
      id: row.id,
      inspection: row.inspection,
      at: row.at,
      amount: wireMoney(amount, currency),
      creditAmount: wireMoney(creditAmount, currency),
      tax: wireMoney(tax, currency),
      credits: credits.forRefund(row.id, currency),
      parts,
    };
  });
});

const partOfOrder = Effect.fnUntraced(function* ({
  id,
  refund,
}: InputOf<typeof orders, "check_refund">) {
  yield* canRefund;
  const row = yield* (yield* Books).refunds.one(refund);
  const orders = yield* refundsFor(id);
  if (
    !row ||
    !orders.some((order) =>
      order.parts.some((part) => part.request === row.request && part.payment === row.source),
    )
  )
    return yield* changed;
  return row;
});

export const checkPart = Effect.fn("orders.checkRefund")(function* (
  input: InputOf<typeof orders, "check_refund">,
) {
  yield* checkRefund(yield* partOfOrder(input));
});

export const retryPart = Effect.fn("orders.retryRefund")(function* (
  input: InputOf<typeof orders, "retry_refund">,
) {
  const row = yield* partOfOrder(input);
  if (row.state !== "failed") return yield* changed;
  yield* refundAgain({ refund: row.id });
}, transaction);
