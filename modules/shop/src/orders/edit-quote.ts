import { exact, partOf, sumOf } from "@repo/definition/numbers/server";
import { taxTotal } from "@repo/invoices/amounts";
import type { InputOf } from "@repo/module/contract";
import { hash, staffRefusal } from "@repo/module/runtime";
import { checkOrderAmount } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { productsOf } from "../cart/selection.ts";
import { cashSettings } from "../checkout/cash.ts";
import type { orders } from "../contract/orders.ts";
import { listDeliveries, weightsOf } from "../delivery/rows.ts";
import { parcelTerms } from "../delivery/ways.ts";
import { amountOf } from "../rules/totals.ts";
import { orderChanged, placedOrder } from "../staff/refuse.ts";
import { alternatives, outstanding } from "../staff/revisions.ts";
import { Part, reviewStock, stockDelta } from "../stock/revision.ts";
import { agreedCalculator, quoteTax, taxFactsOf } from "../tax/at-checkout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { ridesAlong } from "./cash.ts";
import { fundingOf } from "./funding.ts";
import { cannotReprice, revisionTax } from "./reprice.ts";
import { changesOf, EditedSale } from "./revisions.ts";
import { costOf, hereOf, itemsIn, linesOfOrder, type OrderRow, type SaleLine } from "./rows.ts";

export type Edit = InputOf<typeof orders, "review_edit">;
export const Snapshot = Schema.fromJsonString(
  Schema.Struct({
    ...EditedSale.fields,
    changed: Schema.Array(Schema.String),
    reserve: Schema.Array(Part),
    paid: Schema.Int,
    credit: Schema.Int,
  }),
);

export const editContext = Effect.fnUntraced(function* (order: OrderRow) {
  const lines = yield* linesOfOrder(order.id);
  const editable = yield* outstanding(order, lines);
  if (
    !editable.length ||
    lines.some((line) => line.exchange_value !== null || line.returned || line.cancelled)
  )
    return yield* staffRefusal("condition", forStaff.said("order.outstanding"));
  const funding = yield* fundingOf(order.id);
  if (funding.held || funding.checking)
    return yield* staffRefusal("condition", forStaff.said("order.checking"));
  if (funding.refunded || funding.goingBack)
    return yield* staffRefusal("condition", forStaff.said("order.priceAfterReturn"));
  return { lines, editable, paid: funding.paid, credit: funding.credit };
});

const invalid = staffRefusal("invalid", forStaff.said("draft.stock"));
const saleLines = Schema.encodeSync(EditedSale.fields.lines);

export const inputsForEdit = Effect.fnUntraced(function* ({
  id,
  revision,
  changes,
  additions,
}: Edit) {
  const order = yield* placedOrder(id);
  if (order.revision !== revision || !order.tax_terms) return yield* orderChanged;
  const { lines, editable, paid, credit } = yield* editContext(order);
  const changed = new Set(changes.map((change) => change.line));
  if (
    changes.length !== changed.size ||
    changes.some((change) => !editable.some((line) => line.id === change.line))
  )
    return yield* staffRefusal("condition", forStaff.said("order.outstanding"));
  const products = yield* productsOf(additions.map((item) => item.variant));
  const offers = yield* alternatives(order, [...editable, ...products]);
  const facts = yield* taxFactsOf([...offers.keys()]);
  const goods: SaleLine[] = [];
  const extras = lines.filter((line) => line.kind !== "item");
  let position = Math.max(...lines.map((line) => line.position)) + 1;
  for (const line of itemsIn(lines)) {
    const change = changes.find((item) => item.line === line.id);
    if (!change) {
      goods.push(line);
      continue;
    }
    const { quantity, variant } = change;
    if (!quantity) continue;
    const same = variant === line.variant;
    if (same && quantity === line.quantity) return yield* invalid;
    const offer = offers.get(variant);
    if ((!same || quantity > line.quantity) && (!offer || offer.product !== line.product))
      return yield* invalid;
    const replacement = !same && offer;
    const price = replacement ? replacement.price : line.price;
    const amount = amountOf({ price, quantity });
    // The original discount covers only the units the buyer keeps.
    const discount = Math.min(
      amount,
      partOf(line.discount, Math.min(quantity, line.quantity), line.quantity),
    );
    const fact = facts.get(variant);
    goods.push({
      ...line,
      quantity,
      variant,
      price,
      amount,
      discount,
      value: exact(amount).minus(discount).units,
      ...(replacement && {
        title: replacement.title,
        options: replacement.options,
        sku: replacement.sku,
        list_id: replacement.list,
        tax_class: fact?.kind ?? null,
        hs_code: fact?.hsCode ?? null,
        tax_rate: null,
      }),
      quoted_waiting: 0,
      quoted_comes_on: null,
    });
  }
  for (const [index, { variant, quantity }] of additions.entries()) {
    const offer = offers.get(variant);
    if (!offer) return yield* invalid;
    const fact = facts.get(variant);
    const amount = amountOf({ price: offer.price, quantity });
    const line = `${id}:${revision}:${index}`;
    changed.add(line);
    goods.push({
      id: line,
      position: position++,
      kind: "item",
      product: offer.product,
      variant,
      quantity,
      title: offer.title,
      options: offer.options,
      sku: offer.sku,
      list_id: offer.list,
      price: offer.price,
      tax_class: fact?.kind ?? null,
      hs_code: fact?.hsCode ?? null,
      tax_rate: null,
      amount,
      discount: 0,
      value: amount,
      exchange_value: null,
      taxes: [],
      no_tax: order.tax_terms.registration ? null : lines[0]!.no_tax,
      quoted_waiting: 0,
      quoted_comes_on: null,
    });
  }
  if (!changed.size || !goods.length) return yield* invalid;
  let rounding = costOf([...goods, ...extras]).total % order.cash_unit;
  for (const [index, line] of goods.entries()) {
    if (!rounding || !changed.has(line.id)) continue;
    const less = Math.min(rounding, line.value);
    goods[index] = {
      ...line,
      value: exact(line.value).minus(less).units,
      discount: sumOf([line.discount, less]),
    };
    rounding = exact(rounding).minus(less).units;
  }
  if (rounding) return yield* invalid;
  const delta = stockDelta(lines, goods);
  // The agreed delivery charge stays fixed, but the parcel still has to fit the service.
  if (order.delivery_id && delta.some((item) => item.units > 0)) {
    const methods = yield* listDeliveries({ id: order.market, currency: order.currency });
    const method = methods.find((one) => one.id === order.delivery_id);
    const unavailable = staffRefusal("condition", forStaff.said("edit.delivery"));
    if (!method || method.collects !== order.collects) return yield* unavailable;
    const original = new Map(lines.map((line) => [line.id, line]));
    const parcel = goods.flatMap((line) => {
      const before = original.get(line.id);
      if (!before || changed.has(line.id)) return [line];
      const quantity = hereOf(before);
      return quantity ? [{ ...line, quantity, value: before.unbilled_value }] : [];
    });
    const grams = yield* weightsOf(parcel.map((line) => line.variant!));
    const { price, notTaken } = parcelTerms(
      method,
      parcel.map((line) => ({
        title: line.title,
        tags: offers.get(line.variant!)?.tags ?? [],
        quantity: line.quantity,
        grams: grams(line.variant!),
      })),
      costOf(parcel).total,
    );
    if (price === null || notTaken.length) return yield* unavailable;
    if (order.pay_by === "cash") {
      const { most } = yield* cashSettings(order.currency);
      if (most !== null && costOf([...goods, ...extras]).total > most) return yield* unavailable;
    }
  }
  const { reserve, net } = yield* reviewStock(id, delta);
  const taxable = [...goods, ...extras.filter(ridesAlong)];
  return {
    id,
    revision,
    number: (yield* changesOf(id)).length + 2,
    paid,
    credit,
    currency: order.currency,
    payBy: order.pay_by,
    notify: order.email !== null,
    before: saleLines(lines),
    taxable: saleLines(taxable),
    dispatchedCharges: saleLines(extras.filter((line) => !ridesAlong(line))),
    changed: [...changed],
    reserve,
    holds: [...net].filter(([, units]) => units < 0),
    tax: yield* revisionTax(order, taxable),
    calculator: order.tax_terms.calculator,
  };
});

function summary(lines: readonly SaleLine[]) {
  const { delivery, discount, fee, total, tax } = costOf(lines);
  return {
    delivery: delivery.price,
    method: delivery.title,
    fee: fee?.price ?? 0,
    discount,
    total,
    tax,
    items: itemsIn(lines).map(
      ({ variant, title, options, quantity, price, discount, value, taxes }) => ({
        variant: variant!,
        title,
        options,
        quantity,
        price,
        discount,
        value,
        tax: taxTotal(taxes),
      }),
    ),
  };
}

export const quoteEdit = Effect.fnUntraced(function* (edit: Edit) {
  const inputs = yield* inputsForEdit(edit);
  const { number, taxable, dispatchedCharges, currency, paid, credit, reserve } = inputs;
  const changed = [...inputs.changed];
  const taxes = inputs.tax && (yield* quoteTax(inputs.tax));
  if (inputs.tax && !taxes) return yield* cannotReprice;
  const lines: SaleLine[] = [];
  for (const [index, line] of taxable.entries()) {
    const tax = taxes?.taxes[index];
    if (!tax || (line.kind === "item" && !changed.includes(line.id))) {
      if (tax && (line.no_tax === "export") !== (tax.noTax === "export"))
        return yield* cannotReprice;
      lines.push(line);
      continue;
    }
    const revised = { ...line, taxes: tax.taxes, tax_rate: tax.source, no_tax: tax.noTax };
    if (line.kind !== "item" && !Equal.equals(revised, line)) changed.push(line.id);
    lines.push(revised);
  }
  lines.push(...dispatchedCharges);
  const before = summary(inputs.before);
  const after = summary(lines);
  const difference = exact(after.total).minus(before.total).units;
  const balance = exact(after.total).minus(paid).units;
  const due = Math.max(0, balance);
  if (difference && due && inputs.payBy === "online") yield* checkOrderAmount(currency, due);
  const terms = {
    currency,
    before,
    after,
    difference,
    due,
    credit: Math.max(0, -balance),
  };
  const calculator = taxes?.terms.calculator ?? inputs.calculator;
  const reviewed = yield* hash(JSON.stringify([inputs, lines, agreedCalculator(calculator)]));
  return {
    inputs,
    terms,
    snapshot: { reviewed, number, lines, calculator, changed, reserve, paid, credit },
  };
});
