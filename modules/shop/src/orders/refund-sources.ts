import type { DocumentLine } from "@repo/invoices/contract";
import { ask, Database, rowsOf } from "@repo/module/runtime";
import { orderMoney } from "@repo/payments/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { allocationsFor, creditOn, type Allocations } from "./allocations.ts";
import { coveredBy } from "./coverage.ts";
import { lateCreditParts } from "./invoice.ts";
import type { ReturnedPiece } from "./returned.ts";
import type { OrderRow } from "./rows.ts";
import { countsAsFundingUse } from "./sales.ts";

type Purpose = "refunds" | "transfers";

type FundingUse = {
  readonly allocation: number;
  readonly piece: number | null;
  readonly parcel: number | null;
  readonly line: string | null;
  readonly amount: number;
};

// One late cash receipt can cover both a recovered item and rounding on the first invoice.
function lateUses(
  payment: string,
  taken: readonly FundingUse[],
  bySource: ReadonlyMap<string, DocumentLine>,
) {
  const amount = taken.reduce((sum, use) => sum + use.amount, 0);
  const shares = Array.from(
    Map.groupBy(taken, (use) => use.line),
    ([line, uses]) => ({
      line,
      remaining: uses.reduce((sum, use) => sum + use.amount, 0),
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
      credit.amount -= amount;
      left -= amount;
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
        AND ${sql.literal(countsAsFundingUse)} AND (u.piece IS NULL OR b.parcel_id=p.id)) AS used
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
        const amount = Math.min(share.left, piece.value - piece.paid);
        if (!amount) continue;
        const ranges = coverage.get(share.id) ?? new Map<number, Range>();
        ranges.set(piece.parcel, {
          start: piece.paid,
          end: piece.paid + amount,
          left: own ? amount - piece.used : amount,
        });
        coverage.set(share.id, ranges);
        piece.paid += amount;
        share.left -= amount;
      }
    }
  }
  const late = new Map<number, string>();
  for (const piece of pieces)
    if (piece.late && piece.payment) late.set(piece.parcel, piece.payment);
  return { coverage, late };
});

export const refundSources = Effect.fnUntraced(function* (id: string, byCash = false) {
  const allocated = yield* allocationsFor([id]);
  const receipts = yield* ask(orderMoney, "of", { order: id });
  const cash = byCash ? yield* cashCoverage(id, allocated) : null;
  const offsets = new Map<string, number>();
  const available = receipts
    .filter((p) => p.state === "paid" && !p.isMistaken && !p.isCancelled)
    .map((p) => {
      const credit = creditOn(p, allocated);
      const parts = allocated.get(p.id) ?? [];
      const shares = parts.map(({ id, line, amount, remaining }) => {
        const start = line === null ? 0 : (offsets.get(line) ?? 0);
        if (line !== null) offsets.set(line, start + amount);
        return { id, line, start, end: start + amount, left: line === null ? credit : remaining };
      });
      const transferred = parts.reduce((sum, part) => sum + part.transferred, 0);
      return {
        payment: p.id,
        credit,
        left: p.amount - p.refunded - transferred,
        shares: new Map(shares.map((share) => [share.line, share])),
        refunds: new Array<FundingUse>(),
        transfers: new Array<FundingUse>(),
      };
    });
  type Receipt = (typeof available)[number];
  const take = (
    receipt: Receipt,
    line: string | null,
    limit: number,
    piece?: Portion,
    purpose: Purpose = "refunds",
  ) => {
    const share = receipt.shares.get(line);
    if (!share) return 0;
    const amount = Math.min(limit, receipt.left, share.left);
    if (amount <= 0) return 0;
    receipt.left -= amount;
    share.left -= amount;
    receipt[purpose].push({
      allocation: share.id,
      piece: piece?.id ?? null,
      parcel: piece?.parcel ?? null,
      line,
      amount,
    });
    return amount;
  };
  // Online tenders cover consecutive amounts of a line in dispatch order. A courier
  // collects against a particular parcel even when the parcels arrive out of order.
  function takePiece(piece: Portion, limit: number, purpose: Purpose = "refunds") {
    let left = limit;
    for (const receipt of available) {
      const share = receipt.shares.get(piece.line);
      if (!share) continue;
      const range = cash && piece.parcel ? cash.coverage.get(share.id)?.get(piece.parcel) : share;
      if (!range) continue;
      const overlap = coveredBy(piece.coverage, range);
      const reserved =
        purpose === "transfers"
          ? (receipt.refunds.find((use) => use.piece === piece.id)?.amount ?? 0)
          : 0;
      const used = take(
        receipt,
        piece.line,
        Math.min(left, overlap - reserved, range.left),
        piece,
        purpose,
      );
      if (range !== share) range.left -= used;
      left -= used;
    }
    return limit - left;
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

export const refundableUnsent = Effect.fnUntraced(function* (
  id: string,
  pieces: readonly Portion[],
) {
  const { takePiece } = yield* refundSources(id);
  return pieces.reduce((sum, piece) => sum + takePiece(piece, piece.value), 0);
});

export function usesFor(
  available: Effect.Success<ReturnType<typeof refundSources>>["available"],
  recovered: ReadonlyMap<number, string>,
  bySource: ReadonlyMap<string, DocumentLine>,
  issuer: OrderRow["issuer_id"],
) {
  const late = new Set(recovered.values());
  const parts = [];
  const transfers = [];
  for (const { payment, refunds, transfers: carried } of available) {
    const amount = refunds.reduce((sum, use) => sum + use.amount, 0);
    const lateCash = late.has(payment) && issuer;
    const split = (uses: readonly FundingUse[], balances: ReadonlyMap<string, DocumentLine>) => {
      const ordinary = [];
      const lateItems = [];
      for (const use of uses) {
        if (lateCash && (use.parcel === null || recovered.get(use.parcel) === payment))
          lateItems.push(use);
        else ordinary.push({ ...use, source: use.line });
      }
      return lateItems.length ? [...ordinary, ...lateUses(payment, lateItems, balances)] : ordinary;
    };
    const uses = split(refunds, bySource);
    if (amount) parts.push({ payment, uses, amount });
    if (!carried.length) continue;
    // Only the balance after the downgrade can travel with the replacement.
    const remaining = new Map<string, DocumentLine>(bySource);
    for (const use of uses) {
      const line = use.source && remaining.get(use.source);
      if (line) remaining.set(line.source, { ...line, gross: line.gross - use.amount });
    }
    transfers.push(...split(carried, remaining));
  }
  return { parts, transfers };
}
