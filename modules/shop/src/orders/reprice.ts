import { exact } from "@repo/definition/numbers/server";
import { taxTotal } from "@repo/invoices/amounts";
import { staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Offered } from "../catalogue/product.ts";
import type { Revision } from "../contract/revisions.ts";
import { taxPlaceOf } from "../rules/tax-area.ts";
import { deliveryKind, taxInputs } from "../rules/tax.ts";
import { chargeForTax, quoteTax, taxFactsOf } from "../tax/at-checkout.ts";
import { rateFor, readOwnRates } from "../tax/rates.ts";
import { forStaff } from "../texts/staff/index.ts";
import { itemsIn, type LineRow, type OrderRow, type SaleLine } from "./rows.ts";

export const cannotReprice = staffRefusal("condition", forStaff.said("order.taxChanged"));

export const reprice = Effect.fnUntraced(function* (
  order: OrderRow,
  lines: readonly LineRow[],
  lineId: string,
  before: Revision["before"],
  { variant, title, sku, options, price, list }: Offered,
) {
  const facts = (yield* taxFactsOf([variant])).get(variant);
  const taxClass = facts?.kind ?? null;
  const code = facts?.hsCode ?? null;
  const item = { ...before, variant, title, sku, options, price, list, taxClass, code };
  if (price === before.price && taxClass === before.taxClass && code === before.code)
    return { item, tax: null };

  // The original discount belongs to this line. Shipping and other lines are already agreed.
  const unit = order.cash_unit;
  const all = exact(price).times(before.quantity);
  const amount = all.units;
  const discounted = Math.max(0, all.minus(before.discount).units);
  const rest = exact(before.total).minus(before.value);
  const total = rest.plus(discounted).ratio(1, unit, "down").times(unit);
  const value = total.minus(rest).units;
  if (value < 0) return yield* staffRefusal("condition", forStaff.said("order.replacement"));
  const exchangeValue =
    before.exchangeValue === null
      ? null
      : exact(before.exchangeValue).plus(value).minus(before.value).units;
  const discount = all.minus(value).units;
  const revised = { ...item, exchangeValue, value, discount, total: total.units };
  const goods = itemsIn(lines).map((line) =>
    line.id === lineId
      ? { ...line, tax_class: taxClass, hs_code: code, amount, value, tax_rate: null }
      : line,
  );
  const inputs = yield* revisionTax(order, goods);
  const tax = inputs && {
    inputs,
    position: goods.findIndex((line) => line.id === lineId),
    exports: goods.map((line) => line.no_tax === "export"),
  };
  return { item: revised, tax };
});

export const revisionTax = Effect.fnUntraced(function* (
  order: OrderRow,
  lines: readonly SaleLine[],
) {
  const terms = order.tax_terms;
  if (!terms?.registration || !terms.seller || !terms.on || !order.issuer_id) return null;
  const { seller, registration, destination, on, calculator, quotedAddress } = terms;
  if (calculator.kind === "provider") {
    if (!quotedAddress) return yield* cannotReprice;
    return {
      kind: "provider" as const,
      provider: calculator.id,
      seller,
      registration,
      on,
      to: quotedAddress,
      currency: order.currency,
      lines: lines.map((line) =>
        line.kind === "item"
          ? {
              id: `item-${line.position}`,
              isGoods: true,
              quantity: line.quantity,
              taxClass: line.tax_class,
              code: line.hs_code,
              amount: line.amount,
              value: line.value,
            }
          : chargeForTax(line.kind, line.value),
      ),
    };
  }
  const rates = yield* readOwnRates;
  const delivery = lines.find((line) => line.kind === "delivery");
  const local = taxInputs({
    from: { id: order.issuer_id, place: taxPlaceOf(seller.place), collects: [registration] },
    to: destination,
    currency: order.currency,
    lines: lines.map((line) => ({
      isGoods: line.kind === "item",
      quantity: line.quantity,
      kind: line.tax_class,
      amount: line.amount,
      value: line.value,
      agreed: line.tax_rate,
    })),
    rateFor: (kind, of, to) =>
      kind === deliveryKind && delivery ? delivery.tax_rate : rateFor(rates, kind, of, to, on),
  });
  return { kind: "pakshi" as const, seller, on, destination, order: local };
});

export const taxedReplacement = Effect.fnUntraced(function* ({
  item,
  tax: calculation,
}: Effect.Success<ReturnType<typeof reprice>>) {
  if (!calculation) return item;
  const { inputs, position, exports } = calculation;
  const result = yield* quoteTax(inputs);
  const tax = result?.taxes[position];
  if (
    !tax ||
    result.taxes.some(
      ({ noTax }, index) => index !== position && (noTax === "export") !== exports[index],
    )
  )
    return yield* cannotReprice;

  return {
    ...item,
    ...tax,
    calculator: result.terms.calculator,
    tax: exact(item.tax).minus(taxTotal(item.taxes)).plus(taxTotal(tax.taxes)).units,
  };
});
