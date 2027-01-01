import { million } from "@repo/definition/numbers";
import { exact, moneyOf, partOf, shares, sumOf, sumOfMoney } from "@repo/definition/numbers/server";
import { variantLabel } from "@repo/definition/values";
import { creditFits, creditPart, documentLine, lessCredit, taxTotal } from "@repo/invoices/amounts";
import { invoices, type DocumentLine } from "@repo/invoices/contract";
import { ask, Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import type { OrderPayment } from "@repo/payments/contract";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Revision } from "../contract/revisions.ts";
import { drop, type Pool } from "../rules/books.ts";
import { forStaff } from "../texts/staff/index.ts";
import { allocationsFor } from "./allocations.ts";
import { parcelPieces, type ParcelRow } from "./parcels.ts";
import { saleFields } from "./revisions.ts";
import { BillingText, type LineRow, type OrderRow, type SaleLine } from "./rows.ts";
import { testPurchase } from "./sales.ts";

export function sold(line: SaleLine): DocumentLine {
  const { price, quantity, value, taxes, discount } = line;
  const unitNet =
    discount > 0
      ? exact(price).minus(...taxes.map(({ ppm, of }) => partOf(price, ppm, million + of))).units
      : exact(value).minus(taxTotal(taxes)).ratio(1, quantity, "half-up").units;
  const item = documentLine(
    {
      source: line.id,
      title: line.title,
      detail: variantLabel(line.options),
      code: line.hs_code,
      unit: null,
      unitNet,
      noTax: line.no_tax,
      isDiscounted: discount > 0,
    },
    { units: quantity, value, taxes },
    true,
  );
  return {
    ...item,
    taxClass: line.tax_class,
    rateSource: line.tax_rate,
    grossDiscount: discount,
  };
}

export function soldPart(line: SaleLine, { units, value, taxes }: Pool) {
  return sold({
    ...line,
    quantity: units,
    value,
    taxes,
    discount: partOf(line.discount, units, line.quantity),
  });
}

/** Cash is invoiced at placement. An online order can change before the balance is paid. */
export const invoiceOrder = Effect.fn("shop.invoiceOrder")(function* (
  order: OrderRow,
  lines: readonly SaleLine[],
  suppliedAt: number,
) {
  const sale = yield* saleOf(order, suppliedAt);
  if (!sale) return;
  const [first, ...rest] = lines.map(sold);
  if (!first) return;
  yield* ask(invoices, "request", {
    once: `shop:${order.id}:invoice`,
    ...sale,
    lines: [first, ...rest],
  });
});

const readCalculation = rowsOf(Schema.Struct({ calculation: Schema.String, billing: BillingText }));

export const saleOf = Effect.fnUntraced(function* (order: OrderRow, suppliedAt: number) {
  const terms = order.tax_terms;
  if (!terms?.seller || !terms.on || !order.issuer_id) return null;
  const { sql } = yield* Database;
  const [sale] = yield* readCalculation(sql`SELECT coalesce(
      (SELECT change ->> 'reviewed' FROM shop_order_revisions
        WHERE order_id = shop_orders.id ORDER BY number DESC LIMIT 1),
      s.quote_id) AS calculation, s.billing
    FROM shop_orders JOIN shop_order_sales s ON s.order_id = shop_orders.id
    WHERE shop_orders.id = ${order.id} AND (pay_by = 'cash' OR NOT ${sql.literal(testPurchase)})`);
  if (!sale) return null;
  return {
    source: "shop",
    sourceId: order.id,
    kind: "invoice" as const,
    issuer: order.issuer_id,
    sale: {
      seller: terms.seller,
      calculation: sale.calculation,
      registration: terms.registration,
      taxOn: terms.on,
      payment: order.payment_id,
    },
    currency: order.currency,
    language: order.language,
    buyer: sale.billing ?? {
      kind: "individual" as const,
      name: order.name ?? "",
      place: order.address,
    },
    place: terms.destination,
    suppliedAt,
  };
});

export const replacementInvoice = Effect.fnUntraced(function* (
  line: SaleLine,
  after: Revision["after"],
  credits: readonly DocumentLine[],
) {
  // A goodwill credit stays with the item across both documents.
  let replacement = sold({ ...line, ...saleFields(after) });
  for (const credit of credits) {
    if (!creditFits(credit, replacement))
      return yield* staffRefusal("condition", forStaff.said("order.creditTaxChanged"));
    replacement = lessCredit(replacement, credit);
  }
  return replacement;
});

export const adjustInvoice = Effect.fn("shop.adjustInvoice")(function* (
  order: OrderRow,
  { number, at }: Pick<Revision, "number" | "at">,
  changed: readonly string[],
  replacements: readonly DocumentLine[],
) {
  if (!order.paid_once && order.pay_by !== "cash") return;
  const sale = yield* saleOf(order, at);
  if (!sale) return;
  const once = `shop:${order.id}:revision:${number}`;
  const remaining = yield* ask(invoices, "remaining", { source: "shop", sourceId: order.id });
  const before = remaining.filter((line) => changed.includes(line.source));
  if (before.length) {
    const groups =
      before.length === 1
        ? [before]
        : yield* ask(invoices, "credit_groups", {
            source: "shop",
            sourceId: order.id,
            lines: before,
          });
    for (const [index, lines] of groups.entries())
      yield* issueOrderCredit(order, `${once}:credit:${index}`, at, lines);
  }
  const [first, ...rest] = replacements.filter((line) => line.gross > 0);
  if (first) {
    yield* ask(invoices, "request", {
      ...sale,
      once: `${once}:invoice`,
      sale: { ...sale.sale, payment: null },
      lines: [first, ...rest],
    });
  }
});

export const issueOrderCredit = Effect.fnUntraced(function* (
  order: OrderRow,
  once: string,
  at: number,
  lines: readonly DocumentLine[],
) {
  const sale = yield* saleOf(order, at);
  const [first, ...rest] = lines;
  if (!sale || !first) return;
  yield* ask(invoices, "issue", {
    ...sale,
    once,
    kind: "credit_note",
    lines: [first, ...rest],
  });
});

/** Shop reserves the refunds before issuing one credit for all of their lines. */
export const issuingOrderCredit = Context.Reference<boolean>("@repo/shop/issuingOrderCredit", {
  defaultValue: () => false,
});

// A late collection can share an order line with another parcel that is still invoiced.
export const lateSource = (payment: string) => `late:${payment}:`;

export const invoiceLateCash = Effect.fnUntraced(function* (
  order: OrderRow,
  lines: readonly LineRow[],
  parcel: ParcelRow,
  payment: string,
  at: number,
) {
  const sale = yield* saleOf(order, at);
  if (!sale) return;
  const pieces = yield* parcelPieces(parcel.id);
  const mixed = pieces.some((piece) => piece.recovered > 0);
  const [first, ...rest] = lines.flatMap((line) => {
    // Delivery and fees can still be due on another parcel.
    if (line.kind !== "item" && !line.cancelled && order.status !== "cancelled") return [];
    const piece = pieces.find((item) => item.line_id === line.id);
    if (!piece) return [];
    const sold = mixed ? drop(piece, piece.recovered).gone : piece;
    if (!sold.value) return [];
    return [{ ...soldPart(line, sold), source: lateSource(payment) + line.id }];
  });
  if (!first) return;
  yield* ask(invoices, "request", {
    ...sale,
    once: `shop:${order.id}:late:${payment}`,
    sale: { ...sale.sale, payment },
    buyer:
      sale.buyer.kind === "business"
        ? sale.buyer
        : { ...sale.buyer, name: parcel.buyer_name ?? "", place: parcel.address },
    lines: [first, ...rest],
  });
});

/** A rounded cash receipt can also cover the last few pence of an earlier parcel. */
export function lateCreditParts(
  payment: string,
  allocations: readonly { readonly line: string | null; readonly remaining: number }[],
  bySource: ReadonlyMap<string, DocumentLine>,
  amount: number,
) {
  const available = allocations.flatMap(({ line, remaining }) =>
    line === null || remaining <= 0 ? [] : [{ line, remaining }],
  );
  const parts: { line: string; source: string; amount: number }[] = [];
  for (const prefix of [lateSource(payment), ""]) {
    const weights = available.map(({ line, remaining }) =>
      Math.min(remaining, bySource.get(prefix + line)?.gross ?? 0),
    );
    const total = Math.min(amount, sumOf(weights));
    if (!total) continue;
    const amounts = shares(total, weights);
    for (const [index, share] of available.entries()) {
      const used = amounts[index] ?? 0;
      if (!used) continue;
      parts.push({ line: share.line, source: prefix + share.line, amount: used });
      share.remaining = exact(share.remaining).minus(used).units;
    }
    amount = exact(amount).minus(total).units;
    if (!amount) break;
  }
  return parts;
}

/** A cancellation can reach the shop between refunds on different receipts. */
const cancellationLines = Effect.fnUntraced(function* (
  order: OrderRow,
  remaining: readonly DocumentLine[],
  payments: readonly OrderPayment[],
) {
  const paid = payments.filter((p) => p.state === "paid" && !p.isMistaken && p.refunded < p.amount);
  if (!paid.length) return remaining;
  if (order.pay_by === "online") {
    const retained = paid.map((p) =>
      moneyOf(p.amount, p.currency).minus(moneyOf(p.refunded, p.currency)),
    );
    const invoiced = remaining.map((line) => moneyOf(line.gross, order.currency));
    const amount = sumOfMoney(order.currency, invoiced).minus(...retained).units;
    if (amount <= 0) return [];
    const amounts = shares(
      amount,
      remaining.map((line) => line.gross),
    );
    return remaining.flatMap((line, index) => {
      const gross = amounts[index] ?? 0;
      return gross ? [creditPart(line, gross)] : [];
    });
  }

  const allocations = yield* allocationsFor([order.id]);
  const bySource = new Map(remaining.map((line) => [line.source, line]));
  const kept = new Map<string, number>();
  for (const payment of paid) {
    const available = allocations.get(payment.id) ?? [];
    const retained = exact(payment.amount).minus(payment.refunded).units;
    const parts = lateCreditParts(payment.id, available, bySource, retained);
    for (const { source, amount } of parts)
      kept.set(source, sumOf([kept.get(source) ?? 0, amount]));
  }
  return remaining.flatMap((line) => {
    const gross = exact(line.gross).minus(kept.get(line.source) ?? 0).units;
    return gross > 0 ? [creditPart(line, gross)] : [];
  });
});

type Correction =
  | { kind: "cancelled"; payments: readonly OrderPayment[]; request?: string }
  | { kind: "reversed"; payment: string }
  | { kind: "late"; payment: string; request: string; amount: number };

export const creditOrderBalance = Effect.fnUntraced(function* (
  order: OrderRow,
  at: number,
  change: Correction,
) {
  if (!order.issuer_id) return;
  const remaining = yield* ask(invoices, "remaining", { source: "shop", sourceId: order.id });
  let selected: readonly DocumentLine[];
  let reason: string;
  if (change.kind === "cancelled") {
    selected = yield* cancellationLines(order, remaining, change.payments);
    reason = change.request ? `refund:${change.request}` : "cancelled";
  } else if (change.kind === "reversed") {
    selected = remaining.filter((line) => line.source.startsWith(lateSource(change.payment)));
    reason = `reversed:${change.payment}`;
  } else {
    const bySource = new Map(remaining.map((line) => [line.source, line]));
    const allocated = (yield* allocationsFor([order.id])).get(change.payment) ?? [];
    const parts = lateCreditParts(change.payment, allocated, bySource, change.amount);
    selected = parts.map(({ source, amount }) => creditPart(bySource.get(source)!, amount));
    reason = `refund:${change.request}`;
  }
  for (const [number, lines] of Map.groupBy(selected, (line) => line.invoice)) {
    const groups =
      number === undefined && lines.length > 1
        ? yield* ask(invoices, "credit_groups", { source: "shop", sourceId: order.id, lines })
        : [lines];
    for (const [index, group] of groups.entries()) {
      const once = `shop:${order.id}:${reason}:${number ?? `pending:${index}`}`;
      yield* issueOrderCredit(order, once, at, group);
    }
  }
});
