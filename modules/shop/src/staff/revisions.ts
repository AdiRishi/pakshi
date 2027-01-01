import { exact } from "@repo/definition/numbers/server";
import type { InputOf } from "@repo/module/contract";
import { Database, hash, rightsBehind, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { writeOptions } from "../catalogue/options.ts";
import { offeredBy } from "../catalogue/product.ts";
import type { orders } from "../contract/orders.ts";
import type { Revision } from "../contract/revisions.ts";
import { waitingLabels } from "../couriers/rows.ts";
import { fundingOf, prepareRevisionFunding, reviseFunding } from "../orders/funding.ts";
import { adjustInvoice, replacementInvoice } from "../orders/invoice.ts";
import { parcelsOfOrder } from "../orders/parcels.ts";
import { proposals } from "../orders/proposals.ts";
import { refundsFor } from "../orders/refunds.ts";
import { reprice, taxedReplacement } from "../orders/reprice.ts";
import { changesOf, saleFields, writeRevision } from "../orders/revisions.ts";
import {
  costOf,
  hereOf,
  itemsIn,
  linesOfOrder,
  type LineRow,
  type OrderRow,
  writeRateSource,
  writeTaxes,
  writeTaxTerms,
} from "../orders/rows.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { marketById } from "../prices/markets.ts";
import { reviewStock, stockDelta, swapStock } from "../stock/revision.ts";
import { agreedCalculator, unexpired } from "../tax/at-checkout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { orderChanged, canDraft, placedOrder } from "./refuse.ts";

type Change = InputOf<typeof orders, "review_revision">;
const unavailable = staffRefusal("condition", forStaff.said("order.replacement"));

export const outstanding = Effect.fnUntraced(function* (
  order: OrderRow,
  lines: readonly LineRow[],
) {
  const { id } = order;
  if (order.status !== "placed" || (yield* waitingLabels([id])).has(id)) return [];
  const parcels = yield* parcelsOfOrder(id);
  if (parcels.some(({ state }) => state === "packed")) return [];
  const shipped = new Set(parcels.flatMap((parcel) => parcel.things.map(({ line }) => line)));
  return itemsIn(lines).filter((line) => hereOf(line) === line.quantity && !shipped.has(line.id));
});

export const alternatives = Effect.fnUntraced(function* (
  order: OrderRow,
  lines: readonly Pick<LineRow, "product">[],
) {
  const market = yield* marketById(order.market);
  if (market.currency !== order.currency) return yield* orderChanged;
  return yield* offeredBy(
    lines.flatMap(({ product }) => product ?? []),
    order.language,
    market,
    order.account_id,
  );
});

// A refund for shipped goods cannot fund a different replacement or turn into new credit.
function unpaidUpgrade(
  history: Effect.Success<ReturnType<typeof changesOf>>,
  funding: Effect.Success<ReturnType<typeof fundingOf>>,
) {
  const last = history.findLast((entry) => "lines" in entry || entry.requiresApproval);
  if (
    last &&
    "line" in last &&
    last.difference > 0 &&
    funding.toPay?.amount === last.difference &&
    funding.due === last.difference &&
    funding.credit === 0 &&
    funding.paid === last.before.total
  )
    return last;
}

export const revisions = Effect.fn("orders.revisions")(function* ({
  id,
}: InputOf<typeof orders, "revisions">) {
  yield* canDraft;
  const order = yield* placedOrder(id);
  const history = yield* changesOf(id);
  const lines = yield* outstanding(order, yield* linesOfOrder(id));
  const offers = yield* alternatives(order, lines);
  const upgrade =
    history.length && order.paid_once && order.paid_at === null
      ? unpaidUpgrade(history, yield* fundingOf(id))
      : undefined;
  const editable = lines.flatMap((line) => {
    const variants = [...offers.values()].flatMap((offer) => {
      if (offer.product !== line.product || offer.variant === line.variant) return [];
      const { variant, options, sku, price } =
        upgrade?.line === line.id && upgrade.before.variant === offer.variant
          ? upgrade.before
          : offer;
      return [{ variant, options, sku, price }];
    });
    return variants.length ? [{ line: line.id, variants }] : [];
  });
  return {
    revision: order.revision,
    proposals: yield* proposals(id, yield* Clock.currentTimeMillis),
    outstanding: lines.map((line) => line.id),
    market: order.market,
    language: order.language,
    history: history.filter((entry) => "line" in entry),
    editable,
  };
});

const revisionTerms = Effect.fnUntraced(function* ({ id, revision, line, variant }: Change) {
  yield* canDraft;
  const order = yield* placedOrder(id);
  if (order.revision !== revision) return yield* orderChanged;
  const lines = yield* linesOfOrder(id);
  const replace = (yield* outstanding(order, lines)).find((item) => item.id === line);
  if (!replace?.variant)
    return yield* staffRefusal("condition", forStaff.said("order.outstanding"));
  const offer = (yield* alternatives(order, [replace])).get(variant);
  if (!offer || offer.variant === replace.variant) return yield* unavailable;

  const { total, tax } = costOf(lines);
  const funding = yield* fundingOf(id);
  if (funding.held || funding.checking)
    return yield* staffRefusal("condition", forStaff.said("order.checking"));
  const { stock, reserve } = yield* reviewStock(
    id,
    stockDelta([replace], [{ variant, quantity: replace.quantity }]),
  );
  const terms = order.tax_terms!;
  const before = {
    variant: replace.variant,
    title: replace.title,
    options: replace.options,
    sku: replace.sku,
    list: replace.list_id,
    quantity: replace.quantity,
    price: replace.price,
    value: replace.value,
    discount: replace.discount,
    taxClass: replace.tax_class,
    code: replace.hs_code,
    source: replace.tax_rate,
    calculator: terms.calculator,
    exchangeValue: replace.exchange_value,
    taxes: replace.taxes,
    noTax: replace.no_tax,
    total,
    tax: tax ?? 0,
  };
  const history = yield* changesOf(id);
  const upgrade = order.paid_once ? unpaidUpgrade(history, funding) : undefined;
  const restore = upgrade?.line === line && upgrade.before.variant === variant;
  const pricing = restore
    ? { item: upgrade.before, tax: null }
    : yield* reprice(order, lines, line, before, offer);
  const difference = exact(pricing.item.total).minus(total).units;
  if (
    !restore &&
    difference &&
    (funding.refunded || lines.some((item) => item.returned || item.cancelled))
  )
    return yield* staffRefusal("condition", forStaff.said("order.priceAfterReturn"));
  const credits = funding.refunded
    ? (yield* refundsFor(id)).flatMap((row) => row.lines).filter((item) => item.source === line)
    : [];
  const balance = exact(funding.due).minus(funding.credit).plus(difference).units;
  return {
    order,
    replace,
    inputs: {
      sale: {
        id,
        revision,
        line,
        variant,
        number: history.length + 2,
        currency: order.currency,
        before,
      },
      pricing,
      stock,
      reserve,
      difference,
      balance,
      paid: funding.paid,
      refunded: funding.refunded,
      credits,
      notifyBuyer: order.email !== null,
      terms,
    },
  };
});

const quote = Effect.fnUntraced(function* (input: Change) {
  const { order, replace, inputs } = yield* revisionTerms(input);
  const { sale, pricing, difference, balance, credits } = inputs;
  const { before } = sale;
  const after = yield* taxedReplacement(pricing);
  const requiresApproval =
    before.price !== after.price ||
    before.taxClass !== after.taxClass ||
    before.code !== after.code ||
    difference !== 0 ||
    before.noTax !== after.noTax ||
    !Equal.equals(before.taxes, after.taxes);
  const invoice = requiresApproval ? yield* replacementInvoice(replace, after, credits) : null;
  const detail = {
    ...sale,
    after,
    stock: inputs.stock,
    difference,
    taxDifference: exact(after.tax).minus(before.tax).units,
    due: Math.max(0, balance),
    credit: Math.max(0, -balance),
    requiresApproval,
    notifyBuyer: inputs.notifyBuyer,
  };
  const agreed = { ...detail, after: { ...after, calculator: agreedCalculator(after.calculator) } };
  const reviewed = yield* hash(
    JSON.stringify([agreed, inputs.reserve, inputs.paid, inputs.refunded, credits]),
  );
  return {
    order,
    inputs,
    terms: { ...inputs.terms, calculator: after.calculator },
    invoice,
    detail: { ...detail, reviewed },
  };
});

export const reviewRevision = Effect.fn("orders.reviewRevision")(function* (input: Change) {
  return (yield* quote(input)).detail;
});

type Apply = InputOf<typeof orders, "apply_revision">;

const save = Effect.fnUntraced(function* (
  input: Apply,
  { inputs, terms, invoice, detail: current }: Effect.Success<ReturnType<typeof quote>>,
) {
  const { sql } = yield* Database;
  const { order, inputs: latest } = yield* revisionTerms(input);
  if (!Equal.equals(inputs, latest)) return yield* orderChanged;
  const { id, line, after, number } = current;
  const at = yield* Clock.currentTimeMillis;
  if (inputs.pricing.tax && !unexpired(after.calculator, at)) return yield* orderChanged;
  const saved: Revision = {
    ...current,
    at,
    by: (yield* rightsBehind)?.name ?? null,
    buyerApproved: input.buyerApproved,
  };
  yield* sql`INSERT INTO shop_order_revisions(order_id, number, change)
    VALUES (${id},${number},${writeRevision(saved)})`;
  yield* sql`UPDATE shop_order_lines SET ${sql.update({
    ...saleFields(after),
    options: writeOptions(after.options),
    tax_rate: after.source && writeRateSource(after.source),
    taxes: writeTaxes(after.taxes),
    unbilled_value: after.value,
    unbilled_taxes: writeTaxes(after.taxes),
    sent_taxes: writeTaxes(after.taxes.map((tax) => ({ ...tax, amount: 0, base: 0 }))),
  })},
    on_slip = iif(on_slip IS NULL, NULL, -1) WHERE id=${line}`;
  yield* swapStock(id, stockDelta([saved.before], [saved.after]));
  yield* sql`UPDATE shop_orders SET revision=revision+1, updated_at=${at},
    tax_terms=${writeTaxTerms(terms)} WHERE id=${id}`;
  if (invoice) yield* adjustInvoice(order, saved, [line], [invoice]);
  if (current.difference) yield* reviseFunding(id, current.difference);
  if (current.notifyBuyer) yield* yield* emailBuyer(id, { about: "revised", parcel: null });
  return saved;
});

export const applyRevision = Effect.fn("orders.applyRevision")(function* (input: Apply) {
  const proposed = yield* quote(input);
  const { order, detail } = proposed;
  if (detail.reviewed !== input.reviewed) return yield* orderChanged;
  if (detail.requiresApproval && !input.buyerApproved)
    return yield* staffRefusal("condition", forStaff.said("order.approval"));
  if (detail.difference && order.pay_by === "online") yield* prepareRevisionFunding(input.id);
  return yield* transaction(save(input, proposed));
});
