import { taxTotal } from "@repo/invoices/rules";
import { staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Offered } from "../catalogue/product.ts";
import type { Revision } from "../contract/revisions.ts";
import { taxPlaceOf } from "../rules/tax-area.ts";
import { taxInputs } from "../rules/tax.ts";
import { quoteTax, taxFactsOf } from "../tax/at-checkout.ts";
import { rateFor, readOwnRates } from "../tax/rates.ts";
import { forStaff } from "../texts/staff/index.ts";
import { itemsIn, type LineRow, type OrderRow } from "./rows.ts";

const cannotReprice = staffRefusal("condition", forStaff.said("order.taxChanged"));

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
  const amount = price * before.quantity;
  const discounted = Math.max(0, amount - before.discount);
  const rest = before.total - before.value;
  const value = discounted - ((rest + discounted) % order.cash_unit);
  if (value < 0) return yield* staffRefusal("condition", forStaff.said("order.replacement"));
  const exchangeValue =
    before.exchangeValue === null ? null : before.exchangeValue + value - before.value;
  const revised = { ...item, exchangeValue, value, discount: amount - value, total: rest + value };
  const terms = order.tax_terms;
  if (!terms?.registration || !terms.seller || !terms.on || !order.issuer_id)
    return { item: revised, tax: null };
  const { seller, registration, destination, on, calculator, quotedAddress } = terms;
  const goods = itemsIn(lines);
  const changed = {
    position: goods.findIndex((line) => line.id === lineId),
    exports: goods.map((line) => line.no_tax === "export"),
  };
  if (calculator.kind === "provider") {
    if (!quotedAddress) return yield* cannotReprice;
    const inputs = {
      kind: "provider" as const,
      provider: calculator.id,
      seller,
      registration,
      on,
      to: quotedAddress,
      currency: order.currency,
      lines: goods.map((line) => ({
        id: `item-${line.position}`,
        isGoods: true,
        quantity: line.quantity,
        ...(line.id === lineId
          ? { taxClass, code, amount, value }
          : {
              taxClass: line.tax_class,
              code: line.hs_code,
              amount: line.amount,
              value: line.value,
            }),
      })),
    };
    return { item: revised, tax: { ...changed, inputs } };
  }
  const rates = yield* readOwnRates;
  const local = taxInputs({
    from: { id: order.issuer_id, place: taxPlaceOf(seller.place), collects: [registration] },
    to: destination,
    currency: order.currency,
    lines: goods.map((line) => ({
      isGoods: true,
      quantity: line.quantity,
      ...(line.id === lineId
        ? { kind: taxClass, amount, value }
        : { kind: line.tax_class, amount: line.amount, value: line.value, agreed: line.tax_rate }),
    })),
    rateFor: (kind, of, to) => rateFor(rates, kind, of, to, on),
  });
  const inputs = { kind: "pakshi" as const, seller, on, destination, order: local };
  return { item: revised, tax: { ...changed, inputs } };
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
    tax: item.tax - taxTotal(item.taxes) + taxTotal(tax.taxes),
  };
});
