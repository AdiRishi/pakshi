import { wireMoney } from "@repo/definition/wire";
import { DocumentLine, invoices } from "@repo/invoices/contract";
import { creditPart, lessCredit, partOf, taxTotal } from "@repo/invoices/rules";
import { ask, Database, isOneOf, rowsOf, staffRefusal } from "@repo/module/runtime";
import { orderMoney } from "@repo/payments/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { add, drop, type Pool } from "../rules/books.ts";
import { forStaff } from "../texts/staff/index.ts";
import { allocationsFor, creditOn, outstandingCredit } from "./allocations.ts";
import { lateCreditParts, lateSource, saleOf, sold, soldPart } from "./invoice.ts";
import { parcelsOf } from "./parcels.ts";
import { type ReturnedPiece } from "./returned.ts";
import { linesOf, type OrderRow } from "./rows.ts";

const Parts = Schema.Array(
  Schema.Struct({
    payment: Schema.String,
    request: Schema.String,
    allocations: Schema.Array(
      Schema.Struct({ line: Schema.NullOr(Schema.String), amount: Schema.Int }),
    ),
  }),
);
export const readRefunds = rowsOf(
  Schema.Struct({
    id: Schema.String,
    order_id: Schema.String,
    intent: Schema.String,
    approval: Schema.String,
    inspection: Schema.NullOr(Schema.String),
    at: Schema.Int,
    parts: Schema.fromJsonString(Parts),
    lines: Schema.fromJsonString(Schema.Array(DocumentLine)),
  }),
);

const readNotes = rowsOf(
  Schema.Struct({
    refund: Schema.String,
    document: Schema.NullOr(Schema.String),
    number: Schema.NullOr(Schema.String),
    amount: Schema.Int,
    tax: Schema.Int,
  }),
);

export function showCredit(
  { number, amount, tax }: { number: string | null; amount: number; tax: number },
  currency: string,
) {
  return { number, amount: wireMoney(amount, currency), tax: wireMoney(tax, currency) };
}

export const creditsFor = Effect.fnUntraced(function* (orders: readonly string[]) {
  const { sql } = yield* Database;
  const notes = yield* readNotes(sql`SELECT c.* FROM shop_refund_credits c
    JOIN shop_refunds r ON r.id = c.refund WHERE ${isOneOf(sql, "order_id", orders)}
    ORDER BY c.refund, c.position`);
  const grouped = Map.groupBy(notes, (note) => note.refund);
  return {
    notes,
    forRefund: (refund: string, currency: string) =>
      (grouped.get(refund) ?? []).map((note) => showCredit(note, currency)),
  };
});

export const refundsFor = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  return yield* readRefunds(sql`SELECT * FROM shop_refunds WHERE order_id=${id} ORDER BY at,id`);
});

export function refundTotals(
  allocations: (typeof Parts.Type)[number]["allocations"],
  lines: readonly DocumentLine[],
) {
  return {
    amount: allocations.reduce((sum, part) => sum + part.amount, 0),
    ...creditTotals(lines),
  };
}

function creditTotals(lines: readonly DocumentLine[]) {
  return {
    creditAmount: lines.reduce((sum, line) => sum + line.gross, 0),
    tax: lines.reduce((sum, line) => sum + taxTotal(line.taxes), 0),
  };
}

export type Reason =
  | {
      kind: "return" | "exchange" | "combined";
      inspection: string;
      pieces: readonly ReturnedPiece[];
      amount: number;
    }
  | { kind: "goodwill"; payment: string; amount: number };

const refundSources = Effect.fnUntraced(function* (id: string) {
  const allocated = yield* allocationsFor([id]);
  const receipts = yield* ask(orderMoney, "of", { order: id });
  const available = receipts
    .filter((p) => p.state === "paid" && !p.isMistaken && !p.isCancelled)
    .map((p) => {
      const credit = creditOn(p, allocated);
      const shares = (allocated.get(p.id) ?? []).map(({ line, remaining }) => ({
        line,
        left: line === null ? credit : remaining,
      }));
      return {
        payment: p.id,
        credit,
        left: p.amount - p.refunded,
        shares,
        taken: new Map<string | null, number>(),
      };
    });
  const take = (receipt: (typeof available)[number], line: string | null, limit: number) => {
    const share = receipt.shares.find((s) => s.line === line);
    if (!share) return 0;
    const amount = Math.min(limit, receipt.left, share.left);
    if (amount <= 0) return 0;
    receipt.left -= amount;
    share.left -= amount;
    receipt.taken.set(line, (receipt.taken.get(line) ?? 0) + amount);
    return amount;
  };
  function takeLine(line: string, value: number, sources = available) {
    let left = value;
    for (const receipt of sources) left -= take(receipt, line, left);
    return value - left;
  }
  return { available, allocated, receipts, take, takeLine };
});

export const refundableUnsent = Effect.fnUntraced(function* (
  id: string,
  pieces: readonly Pick<ReturnedPiece, "line" | "value">[],
) {
  const { takeLine } = yield* refundSources(id);
  return pieces.reduce((sum, piece) => sum + takeLine(piece.line, piece.value), 0);
});

/** Reserve against the receipts that covered the selected lines, including earlier pending refunds. */
export const refundPlan = Effect.fnUntraced(function* (order: OrderRow, reason: Reason) {
  const { id, currency } = order;
  const original = (yield* linesOf([id])).get(id) ?? [];
  const previous = yield* refundsFor(id);
  const { available, allocated, receipts, take, takeLine } = yield* refundSources(id);
  const parcels = order.pay_by === "cash" ? ((yield* parcelsOf([id])).get(id) ?? []) : [];
  const late = new Set(
    parcels.flatMap((parcel) =>
      parcel.late_cash && parcel.cash_payment ? [parcel.cash_payment] : [],
    ),
  );
  if (
    reason.kind === "goodwill" &&
    !(order.status === "placed" && order.paid_once) &&
    !late.has(reason.payment)
  )
    return yield* staffRefusal("condition", forStaff.said("order.changed"));
  const close =
    reason.kind === "return" && order.status === "cancelled" && order.pay_by === "online";
  const sale = yield* saleOf(order, order.updated_at);
  const balances =
    sale &&
    (close || (order.pay_by === "cash" && (late.size || original.some((line) => line.cancelled))))
      ? yield* ask(invoices, "remaining", { source: "shop", sourceId: id })
      : [];
  const bySource = new Map(balances.map((line) => [line.source, line]));
  if (
    reason.kind === "goodwill" &&
    available.some((receipt) => receipt.payment !== reason.payment && receipt.credit > 0)
  ) {
    const selected = available.find((receipt) => receipt.payment === reason.payment);
    if (!selected || reason.amount > selected.credit)
      return yield* staffRefusal("condition", forStaff.said("return.useCredit"));
  }
  const requested = reason.amount + (close ? outstandingCredit(receipts, allocated) : 0);
  if (requested <= 0)
    return yield* staffRefusal("invalid", forStaff.said("return.amount", { currency }));
  let remaining = requested;
  if (close) {
    for (const receipt of available)
      remaining -= take(receipt, null, Math.min(remaining, receipt.credit));
  }
  if (reason.kind !== "goodwill") {
    for (const piece of reason.pieces) {
      const cash = parcels.find((p) => p.number === piece.parcel)?.cash_payment;
      // A payment-page refund after cancellation can have credited both goods and postage.
      const limit =
        close && sale ? Math.min(piece.value, bySource.get(piece.line)?.gross ?? 0) : piece.value;
      const sources =
        order.pay_by === "cash"
          ? available.filter((receipt) => receipt.payment === cash)
          : available;
      remaining -= takeLine(piece.line, Math.min(remaining, limit), sources);
    }
  }
  // The combined operation allows an explicit adjustment on top of the price of the goods.
  if (
    reason.kind === "goodwill" ||
    (reason.kind === "combined" &&
      order.pay_by === "online" &&
      reason.amount > reason.pieces.reduce((sum, piece) => sum + piece.value, 0))
  ) {
    const targets = available
      .toReversed()
      .filter((receipt) => reason.kind !== "goodwill" || reason.payment === receipt.payment);
    // A price reduction already credited the sale. Only the unapplied money still needs to move.
    for (const receipt of targets) remaining -= take(receipt, null, remaining);
    for (const receipt of targets) {
      if (late.has(receipt.payment)) {
        const shares = allocated.get(receipt.payment) ?? [];
        for (const part of lateCreditParts(receipt.payment, shares, bySource, remaining))
          remaining -= take(receipt, part.line, Math.min(remaining, part.amount));
      }
      for (const share of receipt.shares.toReversed())
        if (share.line !== null) remaining -= take(receipt, share.line, remaining);
    }
  }
  if (remaining && (reason.kind !== "return" || remaining === requested))
    return yield* staffRefusal("invalid", forStaff.said("return.unavailable"));
  const parts = available
    .filter((receipt) => receipt.taken.size)
    .map(({ payment, taken }) => {
      const allocations = Array.from(taken, ([line, amount]) => ({ line, amount }));
      return { payment, allocations, amount: allocations.reduce((sum, a) => sum + a.amount, 0) };
    });
  const allocations = parts.flatMap((part) => part.allocations);
  const credits = parts.flatMap(({ payment, allocations, amount }) => {
    if (late.has(payment) && order.issuer_id) {
      const taken = allocations.map(({ line, amount }) => ({ line, remaining: amount }));
      return lateCreditParts(payment, taken, bySource, amount);
    }
    return allocations.flatMap(({ line, amount }) =>
      line === null ? [] : [{ line, source: line, amount }],
    );
  });
  const returns = reason.kind === "return" || reason.kind === "combined" ? reason.pieces : [];
  const byLine = Map.groupBy(credits, (part) => part.line);
  const lines = original.flatMap((line) => {
    const amounts = Map.groupBy(byLine.get(line.id) ?? [], (part) => part.source);
    return Array.from(amounts, ([source, portions]) => {
      const gross = portions.reduce((sum, part) => sum + part.amount, 0);
      const before = previous.flatMap((row) => row.lines).filter((part) => part.source === source);
      const { invoice: _, ...left } = bySource.get(source) ?? before.reduce(lessCredit, sold(line));
      const returned = returns.flatMap<Pool>((piece) => {
        if (piece.line !== line.id) return [];
        const parcel = parcels.find((p) => p.number === piece.parcel);
        if (!parcel?.late_cash || !parcel.cash_payment || !order.issuer_id)
          return source === line.id ? [piece] : [];
        // Cash can cover the same product on two invoices. Credit the recovered units first.
        const lateLine = lateSource(parcel.cash_payment) + line.id;
        const units = Math.min(piece.units, bySource.get(lateLine)?.quantity ?? 0);
        const split = drop(piece, units);
        if (source === lateLine && units) return [split.gone];
        return source === line.id && split.left.units ? [split.left] : [];
      });
      const [first, ...rest] = returned;
      const goods = first && rest.reduce<Pool>(add, first);
      const quantity = goods?.units ?? 0;
      const grossDiscount = quantity ? partOf(line.discount, quantity, line.quantity) : 0;
      // The last penny travels with the original parcel, even if another one comes back first.
      if (
        goods &&
        goods.value === gross &&
        gross < left.gross &&
        before.every((item) => item.quantity > 0)
      ) {
        return { ...soldPart(line, goods), source };
      }
      return {
        ...creditPart(left, gross),
        quantity,
        grossDiscount,
        discount: quantity && line.discount ? partOf(left.discount, quantity, left.quantity) : 0,
      };
    });
  });
  const groups =
    !lines.length || !sale
      ? []
      : lines.length === 1
        ? [lines]
        : yield* ask(invoices, "credit_groups", { source: "shop", sourceId: id, lines });
  const notes = groups.map((items) => {
    const { creditAmount, tax } = creditTotals(items);
    return { lines: items, amount: creditAmount, tax, number: null };
  });
  return {
    parts,
    lines,
    notes,
    ...refundTotals(allocations, lines),
    revision: order.revision,
    currency,
  };
});
