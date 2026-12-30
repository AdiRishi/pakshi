import { wireMoney } from "@repo/definition/wire";
import { DocumentLine, invoices } from "@repo/invoices/contract";
import { creditPart, lessCredit, partOf, taxTotal } from "@repo/invoices/rules";
import { ask, Database, isOneOf, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { add, drop, type Pool } from "../rules/books.ts";
import { forStaff } from "../texts/staff/index.ts";
import { outstandingCredit } from "./allocations.ts";
import { lateCreditParts, lateSource, saleOf, sold, soldPart } from "./invoice.ts";
import { refundSources, usesFor } from "./refund-sources.ts";
import { type ReturnedPiece } from "./returned.ts";
import { linesOf, type OrderRow } from "./rows.ts";

const readParts = rowsOf(
  Schema.Struct({
    refund: Schema.String,
    request: Schema.String,
    payment: Schema.String,
    amount: Schema.Int,
  }),
);
const refundFields = {
  id: Schema.String,
  order_id: Schema.String,
  inspection: Schema.NullOr(Schema.String),
  at: Schema.Int,
};
export const readRefundHistory = rowsOf(Schema.Struct(refundFields));
export const readRefunds = rowsOf(
  Schema.Struct({
    ...refundFields,
    intent: Schema.String,
    approval: Schema.String,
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

export const refundsWithParts = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const refunds = yield* refundsFor(id);
  const parts = yield* readParts(sql`SELECT p.refund,p.request,a.payment,sum(u.amount) AS amount
    FROM shop_refunds r JOIN shop_refund_parts p ON p.refund=r.id
    JOIN shop_funding_uses u ON u.request=p.request JOIN shop_order_allocations a ON a.id=u.allocation
    WHERE r.order_id=${id} GROUP BY p.request,a.payment ORDER BY p.refund,p.position`);
  const grouped = Map.groupBy(parts, (part) => part.refund);
  return refunds.map((refund) => ({ ...refund, parts: grouped.get(refund.id) ?? [] }));
});

export function refundTotals(
  parts: readonly { readonly amount: number }[],
  lines: readonly DocumentLine[],
) {
  return {
    amount: parts.reduce((sum, part) => sum + part.amount, 0),
    ...creditTotals(lines),
  };
}

function creditTotals(lines: readonly DocumentLine[]) {
  return {
    creditAmount: lines.reduce((sum, line) => sum + line.gross, 0),
    tax: lines.reduce((sum, line) => sum + taxTotal(line.taxes), 0),
  };
}

type Inspected = {
  inspection: string;
  pieces: readonly ReturnedPiece[];
  amount: number;
};

export type Reason =
  | (Inspected & { kind: "return" | "combined" })
  | (Inspected & { kind: "exchange"; limits: readonly { line: string; value: number }[] })
  | { kind: "goodwill"; payment: string; amount: number };

/** Reserve against the receipts that covered the selected lines, including earlier pending refunds. */
export const refundPlan = Effect.fnUntraced(function* (order: OrderRow, reason: Reason) {
  const { id, currency } = order;
  const current = (yield* linesOf([id])).get(id) ?? [];
  const previous = yield* refundsFor(id);
  const { available, allocated, receipts, take, takePiece, recovered } = yield* refundSources(
    id,
    order.pay_by === "cash",
  );
  const late = new Set(recovered.values());
  if (
    reason.kind === "goodwill" &&
    !(order.status === "placed" && order.paid_once) &&
    !late.has(reason.payment)
  )
    return yield* staffRefusal("condition", forStaff.said("order.changed"));
  const close =
    reason.kind === "return" && order.status === "cancelled" && order.pay_by === "online";
  const sale = yield* saleOf(order, order.updated_at);
  const balances = sale ? yield* ask(invoices, "remaining", { source: "shop", sourceId: id }) : [];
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
  if (requested <= 0 && reason.kind !== "exchange")
    return yield* staffRefusal("invalid", forStaff.said("return.amount", { currency }));
  let remaining = requested;
  if (close) {
    for (const receipt of available)
      remaining -= take(receipt, null, Math.min(remaining, receipt.credit));
  }
  if (reason.kind !== "goodwill") {
    const limits =
      reason.kind === "exchange"
        ? new Map(reason.limits.map(({ line, value }) => [line, value]))
        : null;
    for (const piece of reason.pieces) {
      // A payment-page refund after cancellation can have credited both goods and postage.
      const limit =
        limits?.get(piece.line) ??
        (close && sale ? (bySource.get(piece.line)?.gross ?? 0) : piece.value);
      const used = takePiece(piece, Math.min(remaining, piece.value, limit));
      limits?.set(piece.line, limit - used);
      remaining -= used;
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
      for (const share of [...receipt.shares.values()].reverse())
        if (share.line !== null) remaining -= take(receipt, share.line, remaining);
    }
  }
  if (remaining && (reason.kind !== "return" || remaining === requested))
    return yield* staffRefusal("invalid", forStaff.said("return.unavailable"));
  if (reason.kind === "exchange")
    for (const piece of reason.pieces) takePiece(piece, piece.value, "transfers");

  const { parts, transfers } = usesFor(available, recovered, bySource, order.issuer_id);
  const credits = parts.flatMap((part) =>
    part.uses.flatMap(({ line, source, amount }) =>
      line === null || source === null ? [] : [{ line, source, amount }],
    ),
  );
  const returns = reason.kind === "return" || reason.kind === "combined" ? reason.pieces : [];
  const byLine = Map.groupBy(credits, (part) => part.line);
  const lines = current.flatMap((line) => {
    const amounts = Map.groupBy(byLine.get(line.id) ?? [], (part) => part.source);
    return Array.from(amounts, ([source, portions]) => {
      const gross = portions.reduce((sum, part) => sum + part.amount, 0);
      const before = previous.flatMap((row) => row.lines).filter((part) => part.source === source);
      const { invoice: _, ...left } = bySource.get(source) ?? before.reduce(lessCredit, sold(line));
      const returned = returns.flatMap<Pool>((piece) => {
        if (piece.line !== line.id) return [];
        const payment = piece.parcel && recovered.get(piece.parcel);
        if (!payment || !order.issuer_id) return source === line.id ? [piece] : [];
        // Cash can cover the same product on two invoices. Credit the recovered units first.
        const lateLine = lateSource(payment) + line.id;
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
    transfers,
    lines,
    notes,
    ...refundTotals(parts, lines),
    revision: order.revision,
    currency,
  };
});
