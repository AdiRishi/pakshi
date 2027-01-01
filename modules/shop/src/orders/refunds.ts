import { exact, partOf, sumOf } from "@repo/definition/numbers/server";
import { wireMoney } from "@repo/definition/wire";
import { creditFits, creditPart, lessCredit, taxTotal } from "@repo/invoices/amounts";
import { DocumentLine, invoices } from "@repo/invoices/contract";
import { ask, Database, isOneOf, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { add, drop, type Pool } from "../rules/books.ts";
import { orderChanged } from "../staff/refuse.ts";
import { forStaff } from "../texts/staff/index.ts";
import { outstandingCredit } from "./allocations.ts";
import { pieceValue, undeliveredCoverage } from "./coverage.ts";
import { lateCreditParts, lateSource, saleOf, sold, soldPart } from "./invoice.ts";
import {
  refundablePieces,
  refundSources,
  splitCredit,
  surrender,
  usesFor,
} from "./refund-sources.ts";
import { type ReturnedPiece } from "./returned.ts";
import { findOrders, linesOfOrder, type LineRow, type OrderRow } from "./rows.ts";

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

export const creditsOn = Effect.fnUntraced(function* (documents: readonly string[]) {
  const { sql } = yield* Database;
  return yield* readNotes(
    sql`SELECT * FROM shop_refund_credits WHERE ${isOneOf(sql, "document", documents)}`,
  );
});

export const creditsFor = Effect.fnUntraced(function* (orders: readonly string[]) {
  const { sql } = yield* Database;
  const notes = yield* readNotes(sql`SELECT c.* FROM shop_refund_credits c
    JOIN shop_refunds r ON r.id = c.refund WHERE ${isOneOf(sql, "order_id", orders)}
    ORDER BY c.refund, c.position`);
  const grouped = Map.groupBy(notes, (note) => note.refund);
  return {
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
    amount: sumOf(parts.map((part) => part.amount)),
    ...creditTotals(lines),
  };
}

function creditTotals(lines: readonly DocumentLine[]) {
  return {
    creditAmount: sumOf(lines.map((line) => line.gross)),
    tax: sumOf(lines.map((line) => taxTotal(line.taxes))),
  };
}

const notesFor = Effect.fnUntraced(function* (sourceId: string, lines: readonly DocumentLine[]) {
  if (!lines.length) return [];
  const groups = yield* ask(invoices, "credit_groups", { source: "shop", sourceId, lines });
  return groups.map((items) => {
    const { creditAmount, tax } = creditTotals(items);
    return { source: sourceId, lines: items, amount: creditAmount, tax, number: null };
  });
});

function addCredit(line: DocumentLine, more: DocumentLine): DocumentLine {
  return {
    ...line,
    gross: sumOf([line.gross, more.gross]),
    net: sumOf([line.net, more.net]),
    quantity: line.quantity + more.quantity,
    discount: sumOf([line.discount, more.discount]),
    grossDiscount: sumOf([line.grossDiscount ?? 0, more.grossDiscount ?? 0]),
    taxes: line.taxes.map((tax, index) => ({
      ...tax,
      amount: sumOf([tax.amount, more.taxes[index]!.amount]),
      taxable: sumOf([tax.taxable, more.taxes[index]!.taxable]),
    })),
  };
}

type Uses = ReturnType<typeof usesFor>;

// Attach the original parcel's tax once. Later exchanges split the credit carried by the transfer.
function transferCredits(
  transfers: Uses["transfers"],
  pieces: readonly ReturnedPiece[],
  current: readonly LineRow[],
  balances: ReadonlyMap<string, DocumentLine> | null,
  credits: readonly DocumentLine[],
) {
  const byPiece = new Map(pieces.map((piece) => [piece.id, piece]));
  const byLine = new Map(current.map((line) => [line.id, line]));
  const remaining = new Map(balances ?? current.map((line) => [line.id, sold(line)] as const));
  for (const credit of credits) {
    const left = remaining.get(credit.source);
    if (left) remaining.set(credit.source, lessCredit(left, credit));
  }
  const pools = new Map<string, DocumentLine>();
  return transfers.map((use) => {
    if (use.inherited !== null || !use.source) return use;
    const left = remaining.get(use.source);
    if (!left?.gross) return { ...use, source: null };
    const key = `${use.piece}:${use.source}`;
    const piece = byPiece.get(use.piece!)!;
    const original = { ...soldPart(byLine.get(piece.line)!, piece), source: use.source };
    const pool = pools.get(key) ?? (creditFits(original, left) ? original : left);
    const { taken, left: rest } = splitCredit(pool, use.amount);
    pools.set(key, rest);
    remaining.set(use.source, lessCredit(left, taken));
    return { ...use, credit: taken };
  });
}

const inheritedCredits = Effect.fnUntraced(function* (parts: Uses["parts"], exchange: boolean) {
  const inherited = parts.flatMap((part) =>
    part.uses.flatMap((use) => (use.credit ? [{ sale: use.sale, credit: use.credit }] : [])),
  );
  const bySale = Map.groupBy(inherited, (use) => use.sale);
  const lines: DocumentLine[] = [];
  const notes: Effect.Success<ReturnType<typeof notesFor>> = [];
  if (!bySale.size) return { lines, notes };
  const { sql } = yield* Database;
  const orders = yield* findOrders(isOneOf(sql, "id", [...bySale.keys()]));
  for (const [sourceId, uses] of bySale) {
    const original = orders.find((item) => item.id === sourceId)!;
    const invoiced = yield* saleOf(original, original.updated_at);
    const balances = invoiced
      ? yield* ask(invoices, "remaining", { source: "shop", sourceId })
      : [];
    const credits = [];
    for (const [source, portions] of Map.groupBy(uses, (use) => use.credit.source)) {
      const amount = portions.map((use) => use.credit).reduce(addCredit);
      const left = balances.find((line) => line.source === source);
      if (invoiced && !left) continue;
      const selected =
        left && !creditFits(amount, left)
          ? creditPart(left, Math.min(left.gross, amount.gross))
          : amount;
      credits.push(
        exchange ? { ...selected, quantity: 0, discount: 0, grossDiscount: 0 } : selected,
      );
    }
    lines.push(...credits);
    if (invoiced) notes.push(...(yield* notesFor(sourceId, credits)));
  }
  return { lines, notes };
});

// Cancellation already refunds the order's own receipts in full.
export const undeliveredTransfers = Effect.fnUntraced(function* (
  order: OrderRow,
  lines: readonly LineRow[],
) {
  if (!order.paid_once || order.status !== "placed") return null;
  const pending = lines.filter((line) => line.exchange_value !== null);
  if (!pending.length) return null;
  const coverage = yield* undeliveredCoverage(order.id);
  const { available, recovered, takePiece } = yield* refundSources(order.id);
  for (const line of pending) {
    const piece = { line: line.id, value: 0, coverage: { charge: [], carried: coverage(line) } };
    takePiece(piece, pieceValue(piece));
  }
  const { parts } = usesFor(available, recovered, new Map(), order.issuer_id, null);
  if (!parts.length) return null;
  const credits = yield* inheritedCredits(parts, false);
  return { parts, ...credits, ...refundTotals(parts, credits.lines) };
});

type Inspected = {
  inspection: string;
  pieces: readonly ReturnedPiece[];
  amount: number;
};

export type Reason =
  | (Inspected & { kind: "return" | "combined" })
  | (Inspected & { kind: "exchange"; limits: readonly { line: string; value: number }[] })
  | { kind: "goodwill"; payment: string; amount: number };

const readDeduction = rowsOf(Schema.Struct({ left: Schema.Int }));

const returnShipping = Effect.fnUntraced(function* (inspection: string) {
  const { sql } = yield* Database;
  const [row] = yield* readDeduction(sql`SELECT q.deduction - coalesce((
      SELECT sum(f.shipping_deduction) FROM shop_returns r JOIN shop_refunds f ON f.inspection=r.id
      WHERE r.request=q.id),0) AS "left"
    FROM shop_returns i JOIN shop_return_requests q ON q.id=i.request WHERE i.id=${inspection}`);
  return row?.left ?? 0;
});

/** What these receipts give back, as credits on the lines of each invoice. */
function creditLines(
  parts: Uses["parts"],
  {
    order,
    current,
    previous,
    bySource,
    recovered,
    returned,
  }: {
    order: OrderRow;
    current: readonly LineRow[];
    previous: readonly { readonly lines: readonly DocumentLine[] }[];
    bySource: ReadonlyMap<string, DocumentLine>;
    recovered: ReadonlyMap<number, string>;
    returned: readonly ReturnedPiece[];
  },
) {
  const credits = parts.flatMap((part) =>
    part.uses.flatMap(({ line, source, amount, inherited }) =>
      inherited !== null || line === null || source === null ? [] : [{ line, source, amount }],
    ),
  );
  const byLine = Map.groupBy(credits, (part) => part.line);
  return current.flatMap((line) => {
    const amounts = Map.groupBy(byLine.get(line.id) ?? [], (part) => part.source);
    return Array.from(amounts, ([source, portions]) => {
      const gross = sumOf(portions.map((part) => part.amount));
      const before = previous.flatMap((row) => row.lines).filter((part) => part.source === source);
      const { invoice: _, ...left } = bySource.get(source) ?? before.reduce(lessCredit, sold(line));
      const pools = returned.flatMap<Pool>((piece) => {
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
      const [first, ...rest] = pools;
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
}

/** Reserve against the receipts that covered the selected lines, including earlier pending refunds. */
export const refundPlan = Effect.fnUntraced(function* (
  order: OrderRow,
  reason: Reason,
  exchange?: Effect.Success<ReturnType<typeof surrender>>,
) {
  const { id, currency } = order;
  const current = yield* linesOfOrder(id);
  const previous = yield* refundsFor(id);
  const { available, allocated, receipts, take, takePiece, recovered } =
    reason.kind === "exchange"
      ? (exchange ?? (yield* surrender(order, reason.pieces))).sources
      : yield* refundSources(id, order.pay_by === "cash");
  const late = new Set(recovered.values());
  if (
    reason.kind === "goodwill" &&
    !(order.status === "placed" && order.paid_once) &&
    !late.has(reason.payment)
  )
    return yield* orderChanged;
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
  const fee = reason.kind === "return" ? yield* returnShipping(reason.inspection) : 0;
  const gross =
    fee && reason.kind === "return"
      ? yield* refundablePieces(id, reason.pieces, order.pay_by === "cash")
      : reason.amount;
  const shippingDeduction = Math.min(fee, gross);
  const requested = exact(gross)
    .minus(shippingDeduction)
    .plus(close ? outstandingCredit(receipts, allocated) : 0).units;
  if (requested <= 0 && !shippingDeduction && reason.kind !== "exchange")
    return yield* staffRefusal("invalid", forStaff.said("return.amount", { currency }));
  let remaining = requested;
  const took = (amount: number) => {
    remaining = exact(remaining).minus(amount).units;
  };
  if (close) {
    for (const receipt of available) took(take(receipt, null, Math.min(remaining, receipt.credit)));
  }
  if (reason.kind === "return" || reason.kind === "combined") {
    for (const piece of reason.pieces) {
      // A payment-page refund after cancellation can have credited both goods and postage.
      const value = pieceValue(piece);
      const credited =
        close && sale
          ? Math.max(0, exact(piece.value).minus(bySource.get(piece.line)?.gross ?? 0).units)
          : 0;
      took(takePiece(piece, Math.min(remaining, exact(value).minus(credited).units)));
    }
  }
  // The combined operation allows an explicit adjustment on top of the price of the goods.
  if (
    reason.kind === "goodwill" ||
    (reason.kind === "combined" &&
      order.pay_by === "online" &&
      reason.amount > sumOf(reason.pieces.map(pieceValue)))
  ) {
    const targets = available
      .toReversed()
      .filter((receipt) => reason.kind !== "goodwill" || reason.payment === receipt.payment);
    // A price reduction already credited the sale. Only the unapplied money still needs to move.
    for (const receipt of targets) took(take(receipt, null, remaining));
    for (const receipt of targets) {
      if (late.has(receipt.payment)) {
        const shares = allocated.get(receipt.payment) ?? [];
        for (const part of lateCreditParts(receipt.payment, shares, bySource, remaining))
          took(take(receipt, part.line, Math.min(remaining, part.amount)));
      }
      for (const share of [...receipt.shares.values()].reverse())
        if (share.line !== null) took(take(receipt, share.line, remaining));
    }
  }
  if (
    reason.kind !== "exchange" &&
    remaining &&
    (reason.kind !== "return" || remaining === requested)
  )
    return yield* staffRefusal("invalid", forStaff.said("return.unavailable"));
  const { parts, transfers } = usesFor(
    available,
    recovered,
    bySource,
    order.issuer_id,
    reason.kind === "exchange" ? reason.limits : null,
  );
  if (reason.kind === "exchange" && sumOf(parts.map((part) => part.amount)) !== requested)
    return yield* orderChanged;
  const lines = creditLines(parts, {
    order,
    current,
    previous,
    bySource,
    recovered,
    returned: reason.kind === "return" || reason.kind === "combined" ? reason.pieces : [],
  });
  const carried =
    reason.kind === "exchange"
      ? transferCredits(transfers, reason.pieces, current, sale ? bySource : null, lines)
      : [];
  const inherited = yield* inheritedCredits(parts, reason.kind === "exchange");
  const notes = sale ? yield* notesFor(id, lines) : [];
  const allLines = [...lines, ...inherited.lines];
  return {
    parts,
    transfers: carried,
    shippingDeduction,
    lines: allLines,
    notes: [...notes, ...inherited.notes],
    ...refundTotals(parts, allLines),
    revision: order.revision,
    currency,
  };
});
