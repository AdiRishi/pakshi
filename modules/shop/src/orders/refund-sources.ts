import { exact, partOf, sumOf } from "@repo/definition/numbers/server";
import { creditPart, lessCredit } from "@repo/invoices/amounts";
import { DocumentLine } from "@repo/invoices/contract";
import { Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import { paymentsByOrder } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { forStaff } from "../texts/staff/index.ts";
import { allocationsFor, creditOn, type Allocations } from "./allocations.ts";
import { pieceValue } from "./coverage.ts";
import { lateCreditParts } from "./invoice.ts";
import type { ReturnedPiece } from "./returned.ts";
import type { OrderRow } from "./rows.ts";
import { countsAsFundingUse } from "./sales.ts";

type FundingUse = {
  readonly allocation: number;
  readonly inherited: number | null;
  readonly sale: string;
  readonly credit: DocumentLine | null;
  readonly piece: number | null;
  readonly parcel: number | null;
  readonly line: string | null;
  readonly amount: number;
};

const less = (one: number, other: number) => exact(one).minus(other).units;

// One late cash receipt can cover both a recovered item and rounding on the first invoice.
function lateUses(
  payment: string,
  taken: readonly FundingUse[],
  bySource: ReadonlyMap<string, DocumentLine>,
) {
  const amount = sumOf(taken.map((use) => use.amount));
  const shares = Array.from(
    Map.groupBy(taken, (use) => use.line),
    ([line, uses]) => ({
      line,
      remaining: sumOf(uses.map((use) => use.amount)),
    }),
  );
  const credits = lateCreditParts(payment, shares, bySource, amount);
  return taken.flatMap((use) => {
    const portions: (FundingUse & { source: string | null })[] = [];
    let left = use.amount;
    for (const credit of credits) {
      if (credit.line !== use.line || !credit.amount) continue;
      const amount = Math.min(left, credit.amount);
      portions.push({ ...use, amount, source: credit.source });
      credit.amount = less(credit.amount, amount);
      left = less(left, amount);
      if (!left) break;
    }
    if (left) portions.push({ ...use, amount: left, source: null });
    return portions;
  });
}

type Portion = Pick<ReturnedPiece, "line" | "value" | "coverage"> & {
  id?: number;
  parcel?: number | null;
};

const readCash = rowsOf(
  Schema.Struct({
    parcel: Schema.Int,
    payment: Schema.NullOr(Schema.String),
    line: Schema.String,
    value: Schema.Int,
    used: Schema.Int,
    late: Schema.BooleanFromBit,
  }),
);

// A courier may have to collect whole currency units. Match each receipt to its
// own parcel before applying the change it collected for earlier parcels.
const cashCoverage = Effect.fnUntraced(function* (id: string, allocated: Allocations) {
  const { sql } = yield* Database;
  const pieces = yield* readCash(sql`SELECT p.number AS parcel,p.cash_payment AS payment,
    x.line_id AS line,x.value,p.late_cash AS late,
    (SELECT coalesce(sum(u.amount),0) FROM shop_order_allocations a
      JOIN shop_funding_uses u ON u.allocation=a.id
      LEFT JOIN shop_return_pieces b ON b.id=u.piece
      WHERE a.order_id=p.order_id AND a.payment=p.cash_payment AND a.line=x.line_id
        AND u.inherited IS NULL AND ${sql.literal(countsAsFundingUse)}
        AND (u.piece IS NULL OR b.parcel_id=p.id)) AS used
    FROM shop_parcels p JOIN shop_parcel_lines x ON x.parcel_id=p.id
    WHERE p.order_id=${id} AND (p.cash_payment IS NOT NULL OR
      (p.collect=0 AND p.state IN ('sent','delivered'))) ORDER BY p.number`);
  const byLine = Map.groupBy(
    pieces.map((piece) => ({ ...piece, paid: 0 })),
    (piece) => piece.line,
  );
  type Range = { start: number; end: number; left: number };
  const coverage = new Map<number, Map<number, Range>>();
  const payments = new Set(pieces.flatMap(({ payment }) => payment ?? []));
  const shares = Array.from(payments).flatMap((payment) =>
    (allocated.get(payment) ?? []).map((share) => ({ ...share, left: share.amount })),
  );
  for (const own of [true, false]) {
    for (const share of shares) {
      if (!share.line) continue;
      for (const piece of byLine.get(share.line) ?? []) {
        if (own !== (share.payment === piece.payment)) continue;
        const amount = Math.min(share.left, less(piece.value, piece.paid));
        if (!amount) continue;
        const ranges = coverage.get(share.id) ?? new Map<number, Range>();
        ranges.set(piece.parcel, {
          start: piece.paid,
          end: sumOf([piece.paid, amount]),
          left: own ? less(amount, piece.used) : amount,
        });
        coverage.set(share.id, ranges);
        piece.paid = sumOf([piece.paid, amount]);
        share.left = less(share.left, amount);
      }
    }
  }
  const late = new Map<number, string>();
  for (const piece of pieces)
    if (piece.late && piece.payment) late.set(piece.parcel, piece.payment);
  return { coverage, late };
});

const readTransfers = rowsOf(
  Schema.Struct({
    inherited: Schema.Int,
    allocation: Schema.Int,
    sale: Schema.String,
    payment: Schema.String,
    line: Schema.String,
    amount: Schema.Int,
    remaining: Schema.Int,
    credit: Schema.NullOr(Schema.fromJsonString(DocumentLine)),
  }),
);

// The destination spends the transfer. The original allocation is debited only on the first move.
const transfersTo = Effect.fnUntraced(function* (order: string) {
  const { sql } = yield* Database;
  return yield* readTransfers(sql`SELECT u.id AS inherited,u.allocation,a.order_id AS sale,a.payment,
    u.destination AS line,u.amount,u.credit,u.amount-coalesce(sum(child.amount),0) AS remaining
    FROM shop_order_lines l JOIN shop_funding_uses u ON u.destination=l.id
    JOIN shop_order_allocations a ON a.id=u.allocation
    LEFT JOIN shop_funding_uses child ON child.inherited=u.id
    WHERE l.order_id=${order} GROUP BY u.id ORDER BY u.id`);
});

export function splitCredit(line: DocumentLine, value: number) {
  const amount = Math.min(value, line.gross);
  const portion = creditPart(line, amount);
  const quantity = partOf(line.quantity, amount, line.gross);
  const taken = {
    ...portion,
    quantity,
    discount: partOf(line.discount, amount, line.gross),
    grossDiscount: partOf(line.grossDiscount ?? 0, amount, line.gross),
  };
  const left = {
    ...lessCredit(line, taken),
    discount: less(line.discount, taken.discount),
    grossDiscount: less(line.grossDiscount ?? 0, taken.grossDiscount),
  };
  return { taken, left };
}

// Subtract cumulative shares so that rounding follows the parcel, even out of order.
function sliceCredit(line: DocumentLine, start: number, amount: number) {
  if (start >= line.gross) return null;
  const end = splitCredit(line, sumOf([start, amount])).taken;
  if (!start) return end;
  const before = splitCredit(line, start).taken;
  return {
    ...lessCredit(end, before),
    discount: less(end.discount, before.discount),
    grossDiscount: less(end.grossDiscount, before.grossDiscount),
  };
}

function ranges() {
  const offsets = new Map<string | null, number>();
  return <T extends { line: string | null; amount: number; remaining: number }>(share: T) => {
    const start = offsets.get(share.line) ?? 0;
    const end = sumOf([start, share.amount]);
    offsets.set(share.line, end);
    return { ...share, start, end, left: share.remaining };
  };
}

export const refundSources = Effect.fnUntraced(function* (id: string, byCash = false) {
  const allocated = yield* allocationsFor([id]);
  const carried = yield* transfersTo(id);
  const payments = yield* paymentsByOrder([...new Set([id, ...carried.map((use) => use.sale)])]);
  const receipts = payments.get(id) ?? [];
  const cash = byCash ? yield* cashCoverage(id, allocated) : null;
  const inherited = carried.map(ranges());
  const direct = ranges();
  const byPayment = Map.groupBy(inherited, (use) => use.payment);
  const sources = new Map([...payments.values()].flat().map((p) => [p.id, p]));
  // Apply a downgrade to the carried receipts in transfer order, then to the new charge.
  const eligible = [...byPayment.keys()].flatMap((payment) => sources.get(payment) ?? []);
  const available = [...eligible, ...receipts]
    .filter((p) => p.state === "paid" && !p.isMistaken && !p.isCancelled)
    .map((p) => {
      const credit = creditOn(p, allocated);
      const parts = allocated.get(p.id) ?? [];
      const shares = parts.map(({ id: allocation, line, amount, remaining }) =>
        direct({
          allocation,
          inherited: null,
          sale: id,
          credit: null,
          line,
          amount,
          remaining: line === null ? credit : remaining,
        }),
      );
      const transfers = byPayment.get(p.id) ?? [];
      const transferred = parts.map((part) => part.transferred);
      return {
        payment: p.id,
        byLine: Map.groupBy([...transfers, ...shares], (share) => share.line),
        disputed: p.disputed,
        credit,
        left: exact(p.amount).minus(p.refunded, ...transferred).units,
        shares: new Map(shares.map((share) => [share.line, share])),
        refunds: new Array<FundingUse>(),
      };
    });
  type Receipt = (typeof available)[number];
  type Share = Pick<FundingUse, "allocation" | "sale" | "line" | "inherited" | "credit"> & {
    left: number;
  };
  function spend(receipt: Receipt, share: Share, limit: number, piece?: Portion, start = 0) {
    const amount = Math.min(limit, receipt.left, share.left);
    if (amount <= 0) return 0;
    receipt.left = less(receipt.left, amount);
    share.left = less(share.left, amount);
    receipt.refunds.push({
      allocation: share.allocation,
      sale: share.sale,
      inherited: share.inherited,
      credit: share.credit && sliceCredit(share.credit, start, amount),
      piece: piece?.id ?? null,
      parcel: piece?.parcel ?? null,
      line: share.line,
      amount,
    });
    return amount;
  }
  // Goodwill and unapplied credit belong only to the order that collected the payment.
  function take(receipt: Receipt, line: string | null, limit: number) {
    const share = receipt.shares.get(line);
    return share ? spend(receipt, share, limit) : 0;
  }
  // Online tenders cover consecutive amounts of a line in dispatch order. A courier
  // collects against a particular parcel even when the parcels arrive out of order.
  function takePiece(piece: Portion, limit: number) {
    let left = limit;
    for (const receipt of available) {
      for (const share of receipt.byLine.get(piece.line) ?? []) {
        const range =
          cash && piece.parcel ? cash.coverage.get(share.allocation)?.get(piece.parcel) : share;
        if (!range) continue;
        const coverage = share.inherited === null ? piece.coverage.charge : piece.coverage.carried;
        for (const [from, to] of coverage) {
          const start = Math.max(from, range.start);
          const overlap = less(Math.min(to, range.end), start);
          const used = spend(
            receipt,
            share,
            Math.min(left, overlap, range.left),
            piece,
            less(start, range.start),
          );
          if (range !== share) range.left = less(range.left, used);
          left = less(left, used);
        }
      }
    }
    return less(limit, left);
  }
  return {
    available,
    allocated,
    receipts,
    take,
    takePiece,
    recovered: cash?.late ?? new Map<number, string>(),
  };
});

export const surrender = Effect.fnUntraced(function* (
  order: OrderRow,
  pieces: readonly ReturnedPiece[],
) {
  const sources = yield* refundSources(order.id, order.pay_by === "cash");
  const values = new Map<string, number>();
  for (const piece of pieces) {
    const value = sources.takePiece(piece, pieceValue(piece));
    values.set(piece.line, sumOf([values.get(piece.line) ?? 0, value]));
  }
  for (const receipt of sources.available)
    if (receipt.disputed && pieces.some((piece) => receipt.byLine.has(piece.line)))
      return yield* staffRefusal("condition", forStaff.said("order.claimDisputed"));
  return { sources, values };
});

export const refundablePieces = Effect.fnUntraced(function* (
  id: string,
  pieces: readonly Portion[],
  cash = false,
) {
  const { takePiece } = yield* refundSources(id, cash);
  return sumOf(pieces.map((piece) => takePiece(piece, pieceValue(piece))));
});

export function usesFor(
  available: Effect.Success<ReturnType<typeof refundSources>>["available"],
  recovered: ReadonlyMap<number, string>,
  bySource: ReadonlyMap<string, DocumentLine>,
  issuer: OrderRow["issuer_id"],
  limits: readonly { line: string; value: number }[] | null,
) {
  const late = new Set(recovered.values());
  const parts = [];
  const transfers = [];
  const due = limits && new Map(limits.map(({ line, value }) => [line, value]));
  for (const { payment, refunds } of available) {
    const ordinary = [];
    const lateItems = [];
    for (const use of refunds) {
      if (
        late.has(payment) &&
        issuer &&
        (use.parcel === null || recovered.get(use.parcel) === payment)
      )
        lateItems.push(use);
      else
        ordinary.push({
          ...use,
          source: use.inherited === null ? use.line : (use.credit?.source ?? null),
        });
    }
    const selected = lateItems.length
      ? [...ordinary, ...lateUses(payment, lateItems, bySource)]
      : ordinary;
    const uses = [];
    let amount = 0;
    for (const use of selected) {
      if (!due || use.line === null) {
        uses.push(use);
        amount = sumOf([amount, use.amount]);
        continue;
      }
      const remaining = due.get(use.line) ?? 0;
      const back = Math.min(use.amount, remaining);
      if (!back) {
        transfers.push(use);
        continue;
      }
      due.set(use.line, less(remaining, back));
      amount = sumOf([amount, back]);
      const credit = use.credit && creditPart(use.credit, Math.min(use.credit.gross, back));
      uses.push({ ...use, amount: back, credit });
      if (back < use.amount)
        transfers.push({
          ...use,
          amount: less(use.amount, back),
          credit:
            use.credit && credit && credit.gross < use.credit.gross
              ? lessCredit(use.credit, credit)
              : null,
        });
    }
    if (amount) parts.push({ payment, amount, uses });
  }
  return { parts, transfers };
}
