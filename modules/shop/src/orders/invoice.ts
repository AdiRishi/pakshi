import { invoices, type DocumentLine } from "@repo/invoices/contract";
import { documentLine, partOf, taxTotal } from "@repo/invoices/rules";
import { ask } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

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
  const terms = order.tax_terms;
  if (!terms?.seller || !terms.on || !order.issuer_id) return;
  const [first, ...rest] = lines.map(sold);
  if (!first) return;
  yield* ask(invoices, "request", {
    once: `shop:${order.id}:invoice`,
    source: "shop",
    sourceId: order.id,
    kind: "invoice",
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
    lines: [first, ...rest],
  });
});
