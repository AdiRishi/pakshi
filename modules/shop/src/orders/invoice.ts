import { invoices, type DocumentLine } from "@repo/invoices/contract";
import { documentLine, partOf, taxTotal } from "@repo/invoices/rules";
import { ask } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Revision } from "../contract/revisions.ts";
import { saleFields } from "./revisions.ts";
import type { LineRow, OrderRow } from "./rows.ts";

function sold(line: LineRow): DocumentLine {
  const { price, quantity, value, taxes, discount } = line;
  const unitNet =
    discount > 0
      ? price - taxes.reduce((sum, { ppm, of }) => sum + partOf(price, ppm, 1_000_000 + of), 0)
      : Math.round((value - taxTotal(taxes)) / quantity);
  const item = documentLine(
    {
      source: line.id,
      title: line.title,
      detail: Object.values(line.options).join(", "),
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

/** The original order, including cash due at the door, is a single supply. */
export const invoiceOrder = Effect.fn("shop.invoiceOrder")(function* (
  order: OrderRow,
  lines: readonly LineRow[],
  suppliedAt: number,
) {
  const sale = saleOf(order, suppliedAt);
  if (!sale) return;
  const [first, ...rest] = lines.map(sold);
  if (!first) return;
  yield* ask(invoices, "request", {
    once: `shop:${order.id}:invoice`,
    ...sale,
    lines: [first, ...rest],
  });
});

function saleOf(order: OrderRow, suppliedAt: number) {
  const terms = order.tax_terms;
  if (!terms?.seller || !terms.on || !order.issuer_id) return null;
  return {
    source: "shop",
    sourceId: order.id,
    kind: "invoice" as const,
    issuer: order.issuer_id,
    sale: {
      seller: terms.seller,
      registration: terms.registration,
      taxOn: terms.on,
      payment: order.payment_id,
    },
    currency: order.currency,
    language: order.language,
    buyer: { name: order.name ?? "", place: order.address, taxNumber: null },
    place: terms.destination,
    suppliedAt,
  };
}

export const adjustInvoice = Effect.fn("shop.adjustInvoice")(function* (
  order: OrderRow,
  original: LineRow,
  revision: Revision,
) {
  if (!order.paid_once && order.pay_by !== "cash") return;
  const sale = saleOf(order, revision.at);
  if (!sale) return;
  const { before, after, number } = revision;
  const once = `shop:${order.id}:revision:${number}`;
  if (before.value > 0) {
    yield* ask(invoices, "issue", {
      ...sale,
      once: `${once}:credit`,
      kind: "credit_note",
      lines: [sold(original)],
    });
  }
  if (after.value > 0) {
    yield* ask(invoices, "request", {
      ...sale,
      once: `${once}:invoice`,
      sale: { ...sale.sale, payment: null },
      lines: [sold({ ...original, ...saleFields(after) })],
    });
  }
});
