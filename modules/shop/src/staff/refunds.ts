import { fromWire, moneyOf, sumOf, sumOfMoney } from "@repo/definition/numbers/server";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import {
  ask,
  checkPerson,
  Database,
  type Evidence,
  hash,
  recordedAfter,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import { approveOrderRefund, prepareRefund, refundActions, refundOutcomes } from "@repo/payments";
import { orderMoney } from "@repo/payments/contract";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import type { orders } from "../contract/orders.ts";
import { pieceValue } from "../orders/coverage.ts";
import { issueOrderCredit, issuingOrderCredit } from "../orders/invoice.ts";
import { refundSources } from "../orders/refund-sources.ts";
import {
  creditsFor,
  showCredit,
  refundTotals,
  type Reason,
  readRefunds,
  refundPlan,
  refundsWithParts,
  undeliveredTransfers,
} from "../orders/refunds.ts";
import { piecesOf, readReturns } from "../orders/returned.ts";
import { linesOfOrder, type OrderRow } from "../orders/rows.ts";
import type { Described } from "../orders/steps.ts";
import { forStaff } from "../texts/staff/index.ts";
import { orderChanged, placedOrder } from "./refuse.ts";

type Review = InputOf<typeof orders, "review_refund">;
type Approval = Effect.Success<ReturnType<typeof approveOrderRefund>>;
type Plan = Effect.Success<ReturnType<typeof refundPlan>>;
type Prepared = Pick<
  Effect.Success<ReturnType<typeof prepareRefund>>,
  "seen" | "left" | "byHandAt" | "wasByHand"
>;
export const canRefund = checkPerson(["payments.read", "payments.refund"]);
const repeated = staffRefusal("condition", forStaff.said("return.doneBefore"));

export const inspectionOf = Effect.fnUntraced(function* (id: string, inspection: string) {
  const { sql } = yield* Database;
  const [row] =
    yield* readReturns(sql`SELECT * FROM shop_returns WHERE order_id=${id} AND id=${inspection}
    AND revision IS NOT NULL`);
  if (row?.resolution === "cancelled")
    return yield* staffRefusal("condition", forStaff.said("return.unpaid"));
  if (!row || row.resolution !== null) return yield* orderChanged;
  return { ...row, pieces: yield* piecesOf(inspection) };
});

export const claimReturn = Effect.fnUntraced(function* (
  id: string,
  inspection: string,
  resolution: "refund" | "exchange",
) {
  const row = yield* inspectionOf(id, inspection);
  if (resolution === "exchange" && row.origin !== "buyer") return yield* orderChanged;
  const { sql } = yield* Database;
  yield* sql`UPDATE shop_returns SET resolution=${resolution} WHERE id=${inspection}`;
  return row;
});

const prepare = Effect.fnUntraced(function* (
  payments: readonly { payment: string; amount?: number }[],
) {
  const checked = new Map<string, Prepared>();
  for (const { payment, amount } of payments) {
    const bank = yield* prepareRefund({ payment, left: null });
    if (amount !== undefined && bank.left.$money[0] < amount) return yield* orderChanged;
    checked.set(payment, bank);
  }
  return checked;
});

export const reviewPlan = Effect.fnUntraced(function* (
  order: OrderRow,
  reason: Reason,
  plan: Plan,
) {
  const checks = yield* prepare(plan.parts);
  const parts = [];
  for (const { payment, amount } of plan.parts) {
    const bank = checks.get(payment)!;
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
    if (currency !== order.currency) return yield* orderChanged;
    const reason = { kind: "goodwill", payment: target.payment, amount } as const;
    return yield* reviewPlan(order, reason, yield* refundPlan(order, reason));
  }
  const row = yield* inspectionOf(id, target.inspection);
  const { pieces } = row;
  const reason = {
    kind: "return",
    inspection: row.id,
    pieces,
    amount: sumOf(pieces.map(pieceValue)),
  } as const;
  return yield* reviewPlan(order, reason, yield* refundPlan(order, reason));
});

export const reviewRefund = Effect.fn("orders.reviewRefund")(function* (input: Review) {
  const { seen, amount, creditAmount, credits, tax, parts, plan } = yield* reviewOrder(input);
  return {
    seen,
    amount,
    creditAmount,
    credits,
    tax,
    parts,
    ...(plan.shippingDeduction && {
      shippingDeduction: wireMoney(plan.shippingDeduction, plan.currency),
    }),
  };
});

/** The refund that staff approved. It says nothing yet about the transfer at the bank. */
const refundEvidence = Effect.fnUntraced(function* (id: string, once: string, intent: string) {
  const { sql } = yield* Database;
  return {
    other: forStaff.said("return.doneBefore"),
    find: Effect.map(
      readRefunds(sql`SELECT * FROM shop_refunds WHERE id=${once}`),
      ([saved]) => saved && (saved.order_id === id && saved.intent === intent ? "same" : "other"),
    ),
  } satisfies Evidence<unknown, unknown>;
});
const isRefunded = Effect.fnUntraced(function* (id: string, once: string, intent: string) {
  return (yield* (yield* refundEvidence(id, once, intent)).find) !== undefined;
});

const reserve = Effect.fnUntraced(function* (
  order: OrderRow,
  {
    once,
    intent = once,
    inspection,
    decision,
  }: {
    once: string;
    intent?: string;
    inspection: string | null;
    decision?: Approval;
  },
  plan: Pick<Plan, "parts" | "lines" | "notes" | "amount"> & { shippingDeduction?: number },
  checks: ReadonlyMap<string, Prepared>,
) {
  const { id, currency } = order;
  const { sql } = yield* Database;
  const approval = decision ?? (yield* approveOrderRefund());
  const parts = [];
  for (const { payment, amount, uses } of plan.parts) {
    const bank = checks.get(payment);
    if (!bank) return yield* orderChanged;
    const request = yield* approval
      .reserve({
        target: { payment },
        amount: { minorUnits: amount, currency },
        keep: true,
        once: `shop:${once}`,
        seen: bank.seen,
      })
      .pipe(Effect.provideService(issuingOrderCredit, true));
    if (!request) return yield* orderChanged;
    parts.push({ request, uses });
  }
  yield* sql`INSERT INTO shop_refunds ${sql.insert({
    id: once,
    order_id: id,
    inspection,
    intent,
    at: approval.at,
    approval: approval.id,
    shipping_deduction: plan.shippingDeduction ?? 0,
    lines: JSON.stringify(plan.lines),
  })}`;
  for (const [position, { request, uses }] of parts.entries()) {
    yield* sql`INSERT INTO shop_refund_parts ${sql.insert({ refund: once, position, request })}`;
    for (const { allocation, inherited, amount, piece, source } of uses)
      yield* sql`INSERT INTO shop_funding_uses ${sql.insert({
        allocation,
        inherited,
        piece,
        request,
        amount,
        invoice_line: source,
      })}`;
  }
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
    yield* issueOrderCredit(
      note.source === id ? order : yield* placedOrder(note.source),
      key,
      approval.at,
      note.lines,
    );
  }
});

type Checked = Effect.Success<ReturnType<typeof reviewPlan>>;
const reserveChecked = Effect.fnUntraced(function* (
  id: string,
  once: string,
  intent: string,
  checked: Checked,
) {
  yield* canRefund;
  const order = yield* placedOrder(id);
  const plan = yield* refundPlan(order, checked.reason);
  if (!Equal.equals(plan, checked.plan)) return yield* orderChanged;
  const inspection = checked.reason.kind === "goodwill" ? null : checked.reason.inspection;
  yield* reserve(order, { once, intent, inspection }, plan, checked.checks);
});

export const approveRefund = Effect.fn("orders.approveRefund")(function* (
  input: InputOf<typeof orders, "approve_refund">,
) {
  yield* canRefund;
  const { id, once, seen } = input;
  const intent = yield* hash(JSON.stringify([id, input.for, seen]));
  yield* recordedAfter({
    evidence: yield* refundEvidence(id, once, intent),
    repeat: Effect.void,
    prepare: reviewOrder(input),
    perform: Effect.fnUntraced(function* (checked) {
      if (checked.seen !== seen) return yield* orderChanged;
      if (input.for.kind === "return") yield* claimReturn(id, input.for.inspection, "refund");
      yield* reserveChecked(id, once, intent, checked);
    }),
  });
  return { id: once };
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
    return yield* orderChanged;
  if (yield* isRefunded(id, once, checked.seen)) return yield* repeated;
  yield* reserveChecked(id, once, checked.seen, checked);
});

export const prepareCancellation = Effect.fnUntraced(function* (order: OrderRow) {
  const payments = yield* ask(orderMoney, "of", { order: order.id });
  const targets = payments.filter((p) => p.state !== "closed" && !p.isMistaken && !p.isCancelled);
  const lines = yield* linesOfOrder(order.id);
  const plan = yield* undeliveredTransfers(order, lines);
  const paid = targets.filter((p) => p.state === "paid").map((p) => ({ payment: p.id }));
  const checks = yield* prepare([...paid, ...(plan?.parts ?? [])]);
  const amount = sumOfMoney(order.currency, [
    moneyOf(plan?.amount ?? 0, order.currency),
    ...paid.map(({ payment }) => fromWire(checks.get(payment)!.left)),
  ]).units;
  return { targets, plan, amount, checks };
});

export const reserveCancellation = Effect.fnUntraced(function* (
  { order, lines }: Described,
  { targets, plan, checks }: Effect.Success<ReturnType<typeof prepareCancellation>>,
) {
  const fresh = yield* undeliveredTransfers(order, lines);
  if (!Equal.equals(fresh, plan)) return yield* orderChanged;
  const { sql } = yield* Database;
  const approval = yield* approveOrderRefund();
  yield* sql`UPDATE shop_orders SET cancellation_approval = ${approval.id} WHERE id = ${order.id}`;
  for (const { id } of targets) {
    const refund = checks.get(id);
    yield* approval.reserve({
      target: { payment: id },
      amount: null,
      keep: false,
      once: null,
      ...(refund && { seen: refund.seen }),
    });
  }
  if (fresh) {
    yield* reserve(
      order,
      { once: approval.id, inspection: null, decision: approval },
      fresh,
      checks,
    );
    // A late delivery must not spend a delivered sibling's share of the same transfer.
    yield* sql`UPDATE shop_parcel_lines SET coverage=json_set(coverage,'$.carried',json('[]'))
      WHERE parcel_id IN (SELECT id FROM shop_parcels
        WHERE order_id=${order.id} AND state IN ('sent','refused'))`;
  }
});

export const prepareCombined = Effect.fnUntraced(function* (id: string) {
  const { available } = yield* refundSources(id);
  return yield* prepare(available.filter((receipt) => receipt.left > 0));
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
  if (!row || (yield* isRefunded(order.id, once, once))) return yield* repeated;
  const reason = {
    kind: "combined",
    inspection: once,
    pieces: yield* piecesOf(once),
    amount,
  } as const;
  yield* reserve(order, { once, inspection: once }, yield* refundPlan(order, reason), checks);
});

export const orderRefunds = Effect.fn("orders.refunds")(function* ({
  id,
}: InputOf<typeof orders, "refunds">) {
  yield* checkPerson(["orders.read", "payments.read"]);
  const { currency } = yield* placedOrder(id);
  const rows = yield* refundsWithParts(id);
  const credits = yield* creditsFor([id]);
  const payments = rows.flatMap((row) => row.parts.map((part) => part.payment));
  const outcomes = yield* refundOutcomes(payments);
  return rows.map((row) => {
    const { amount, creditAmount, tax } = refundTotals(row.parts, row.lines);
    return {
      id: row.id,
      approval: row.approval,
      inspection: row.inspection,
      at: row.at,
      amount: wireMoney(amount, currency),
      creditAmount: wireMoney(creditAmount, currency),
      tax: wireMoney(tax, currency),
      credits: credits.forRefund(row.id, currency),
      parts: row.parts.flatMap((part) => outcomes(part.request)),
    };
  });
});

const partOfOrder = Effect.fnUntraced(function* ({
  id,
  refund,
}: InputOf<typeof orders, "check_refund">) {
  yield* canRefund;
  const actions = yield* refundActions(refund);
  if (!actions) return yield* orderChanged;
  const { sql } = yield* Database;
  const [found] = yield* sql`SELECT 1 FROM shop_refund_parts p JOIN shop_refunds r ON r.id=p.refund
    JOIN shop_funding_uses u ON u.request=p.request JOIN shop_order_allocations a ON a.id=u.allocation
    WHERE p.request=${actions.request} AND r.order_id=${id} AND a.payment=${actions.payment} LIMIT 1`;
  if (!found) return yield* orderChanged;
  return actions;
});

export const checkPart = Effect.fn("orders.checkRefund")(function* (
  input: InputOf<typeof orders, "check_refund">,
) {
  const { check } = yield* partOfOrder(input);
  yield* check;
});

export const retryPart = Effect.fn("orders.retryRefund")(function* (
  input: InputOf<typeof orders, "retry_refund">,
) {
  const { retry } = yield* partOfOrder(input);
  if (!retry) return yield* orderChanged;
  yield* retry;
}, transaction);
