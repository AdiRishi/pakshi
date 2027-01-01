import { exact, shares, sumOf } from "@repo/definition/numbers/server";
import { newSecret } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Database, hash, recordedAfter, staffRefusal } from "@repo/module/runtime";
import { checkOrderAmount, holdFor } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { linesFor } from "../checkout/pay.ts";
import type { orders } from "../contract/orders.ts";
import { orderUrl } from "../order-page/url.ts";
import { carryOut } from "../orders/carry-out.ts";
import { openBalance, openFunding } from "../orders/funding.ts";
import { holdOrder } from "../orders/holds.ts";
import { describe } from "../orders/paying.ts";
import { surrender, splitCredit } from "../orders/refund-sources.ts";
import { refundPlan } from "../orders/refunds.ts";
import { costOf, linesOfOrder, writeTaxTerms } from "../orders/rows.ts";
import { placeOrder } from "../orders/steps.ts";
import { soldOut } from "../refusals.ts";
import { freeStock } from "../stock/free.ts";
import {
  agreedCalculator,
  chargeForTax,
  goodsForTax,
  quoteTax,
  taxFactsOf,
  taxNow,
  unexpired,
} from "../tax/at-checkout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { claimableOrder, claimEvidence, claimFields, exchangeMade } from "./claims.ts";
import {
  canRefund,
  claimReturn,
  inspectionOf,
  reviewPlan,
  reserveExchangeRefund,
} from "./refunds.ts";
import { orderChanged, canDraft, placedOrder } from "./refuse.ts";
import { alternatives } from "./revisions.ts";

type Selection = InputOf<typeof orders, "review_exchange">;
const unavailable = staffRefusal("condition", forStaff.said("order.replacement"));

const choices = Effect.fnUntraced(function* ({
  id,
  inspection,
}: InputOf<typeof orders, "exchange_choices">) {
  yield* canDraft;
  const order = yield* claimableOrder(id);
  const saved = yield* inspectionOf(id, inspection);
  if (
    saved.origin !== "buyer" ||
    !order.email ||
    (order.pay_by === "cash" && order.paid_at === null)
  )
    return yield* orderChanged;
  const lines = yield* linesOfOrder(id);
  const returned = Map.groupBy(saved.pieces, (piece) => piece.line);
  const selected = lines.filter((line) => returned.has(line.id));
  const offers = yield* alternatives(order, selected);
  const allocate = yield* freeStock([...offers.keys()]);
  const stock = (variant: string, quantity: number, consume = false) => {
    const available = allocate(variant, quantity, consume);
    return available.given === quantity && !available.waiting ? available : null;
  };
  const items = selected.map((line) => {
    const pieces = returned.get(line.id) ?? [];
    const quantity = sumOf(pieces.map((piece) => piece.units));
    return { line, quantity };
  });
  return {
    order,
    items,
    pieces: saved.pieces,
    offers,
    stock,
    delivery: costOf(lines).delivery.title,
  };
});

export const exchangeChoices = Effect.fn("orders.exchangeChoices")(function* (
  input: InputOf<typeof orders, "exchange_choices">,
) {
  const { order, items, offers, stock } = yield* choices(input);
  return items.map(({ line, quantity }) => ({
    line: line.id,
    quantity,
    variants: [...offers.values()].flatMap(({ product, variant, sku, options, title, price }) =>
      product === line.product && variant !== line.variant && stock(variant, quantity)
        ? [{ variant, sku, options, title, price: wireMoney(price, order.currency) }]
        : [],
    ),
  }));
});

const exchangeTerms = Effect.fnUntraced(function* (input: Selection) {
  const { order, items, pieces, offers, stock, delivery } = yield* choices(input);
  if (items.length !== input.items.length) return yield* orderChanged;
  const variants = new Map(input.items.map((item) => [item.line, item.variant]));
  const things = [];
  const values = [];
  const changes = [];
  const merchandise = [];
  const funded = yield* surrender(order, pieces);
  for (const { line, quantity } of items) {
    const value = funded.values.get(line.id)!;
    const offer = offers.get(variants.get(line.id) ?? "");
    if (!offer || offer.product !== line.product || offer.variant === line.variant)
      return yield* unavailable;
    const available = stock(offer.variant, quantity, true);
    if (!available) return yield* soldOut;
    things.push({
      ...offer,
      quantity,
      note: line.note,
      waiting: available.waiting,
      comesOn: available.comesOn,
    });
    values.push(value);
    // The discount on the original pieces still applies to a change of size.
    const change = Math.max(-value, exact(offer.price).minus(line.price).times(quantity).units);
    changes.push(change);
    merchandise.push(sumOf([value, change]));
  }
  const difference = sumOf(changes);
  // Offset increases against decreases before charging or refunding the affected lines.
  const lines = shares(
    Math.max(0, difference),
    changes.map((change) => Math.max(0, change)),
  );
  const credits = shares(
    Math.max(0, -difference),
    changes.map((change) => Math.max(0, -change)),
  );
  const returned = sumOf(values);
  const replacement = sumOf([returned, difference]);
  const facts = yield* taxFactsOf(things.map((item) => item.variant));
  const tax = yield* taxNow(order.currency);
  const inputs = tax.inputs(
    [...goodsForTax(things, lines, facts), chargeForTax("delivery", 0)],
    order.delivery_location?.address ?? order.address,
  );
  const reason = {
    kind: "exchange",
    inspection: input.inspection,
    pieces,
    amount: Math.max(0, -difference),
    limits: items.map(({ line }, index) => ({ line: line.id, value: credits[index] ?? 0 })),
  } as const;
  if (difference < 0) yield* canRefund;
  const plan = yield* refundPlan(order, reason, funded);
  const terms = {
    offer: [
      order.id,
      order.revision,
      input.inspection,
      input.items,
      things,
      merchandise,
      lines,
      returned,
      replacement,
      [...facts],
      tax.issuer,
    ],
    inputs,
    transfers: plan.transfers,
  };
  return {
    order,
    delivery,
    things,
    merchandise,
    lines,
    facts,
    issuer: tax.issuer,
    returned,
    replacement,
    difference,
    reason,
    plan,
    terms,
  };
});

const review = Effect.fnUntraced(function* (input: Selection) {
  const { order, returned, replacement, difference, terms, reason, plan } =
    yield* exchangeTerms(input);
  const taxed = yield* quoteTax(terms.inputs);
  if (!taxed) return yield* staffRefusal("condition", forStaff.said("order.taxChanged"));
  const agreed = {
    ...taxed,
    terms: { ...taxed.terms, calculator: agreedCalculator(taxed.terms.calculator) },
  };
  const seen = yield* hash(JSON.stringify([...terms.offer, agreed, terms.transfers]));
  const money = (value: number) => wireMoney(value, order.currency);
  if (difference > 0) yield* checkOrderAmount(order.currency, difference);
  const refund = difference < 0 ? yield* reviewPlan(order, reason, plan) : null;
  return {
    terms,
    taxed,
    refund,
    shown: {
      seen: refund ? yield* hash(seen, refund.seen) : seen,
      returned: money(returned),
      replacement: money(replacement),
      difference: money(difference),
      parts: refund?.parts ?? [],
    },
  };
});

export const reviewExchange = Effect.fn("orders.reviewExchange")(function* (input: Selection) {
  return (yield* review(input)).shown;
});

const createOrder = Effect.fnUntraced(function* (
  selection: Effect.Success<ReturnType<typeof exchangeTerms>>,
  taxed: Effect.Success<ReturnType<typeof review>>["taxed"],
  seen: string,
  claim: Effect.Success<ReturnType<typeof claimFields>> & { inspection: string },
) {
  const { order, delivery, issuer, difference } = selection;
  const { sql } = yield* Database;
  const id = crypto.randomUUID();
  const link = newSecret(20);
  const page = yield* orderUrl({ link, language: order.language });
  const now = claim.at;
  yield* sql`INSERT INTO shop_orders (id,secret,link,status,staff_draft,updated_at,return_to,came_from,
    account_id,guest,language,email,name,phone,recipient,address,country,market,currency,delivery_id,collects,
    delivery_location,delivery_help,issuer_id,tax_terms,quote_id,quoted_at,draft_billing)
    SELECT ${id},${newSecret(20)},${link},'draft',1,${now},${page.pathname + page.search},'/',
      account_id,guest,language,email,name,phone,recipient,address,country,market,currency,delivery_id,collects,
      delivery_location,delivery_help,${issuer},${writeTaxTerms(taxed.terms)},${seen},${now},
      (SELECT billing FROM shop_order_sales WHERE order_id=${order.id})
    FROM shop_orders WHERE id=${order.id}`;
  const rows = yield* linesFor({ id, language: order.language }, selection, {
    delivery: { name: delivery, price: 0 },
    lines: selection.lines,
    taxes: taxed.taxes,
    fee: 0,
  });
  yield* carryOut([
    ...rows.map(
      (row) =>
        sql`INSERT INTO shop_order_lines ${sql.insert({
          ...row,
          exchange_value: selection.merchandise[row.position] ?? null,
        })}`,
    ),
    ...(yield* holdOrder(id, now + holdFor)),
  ]);
  const destinations = selection.reason.limits.map(({ line }, index) => ({
    line,
    id: rows[index]!.id,
    left: exact(selection.merchandise[index]!).minus(selection.lines[index]!).units,
  }));
  const transfers = selection.plan.transfers.map((use) => ({ ...use }));
  // Cover each replacement from its own surrendered line first. A cheaper size can
  // also pay for an increase on another line in the same exchange.
  for (const own of [true, false]) {
    for (const transfer of transfers) {
      for (const destination of destinations) {
        if (own && transfer.line !== destination.line) continue;
        const amount = Math.min(destination.left, transfer.amount);
        if (amount <= 0) continue;
        const credit = transfer.credit && splitCredit(transfer.credit, amount);
        yield* sql`INSERT INTO shop_funding_uses ${sql.insert({
          allocation: transfer.allocation,
          inherited: transfer.inherited,
          credit: credit ? JSON.stringify(credit.taken) : null,
          piece: transfer.piece,
          invoice_line: transfer.source,
          destination: destination.id,
          amount,
        })}`;
        destination.left = exact(destination.left).minus(amount).units;
        transfer.amount = exact(transfer.amount).minus(amount).units;
        transfer.credit = credit?.left.gross ? credit.left : null;
      }
    }
  }
  // Opening a zero balance issues the replacement invoice inside this transaction.
  yield* sql`INSERT INTO shop_claims ${sql.insert({ ...claim, replacement: id, difference })}`;
  const found = yield* describe(id);
  if (!found) return yield* orderChanged;
  if (difference > 0) {
    yield* placeOrder(found);
    yield* openBalance(yield* placedOrder(id), difference, "exchange");
  } else yield* openFunding(found.order, null);
  return id;
});

export const exchange = Effect.fn("orders.exchange")(function* (
  input: InputOf<typeof orders, "exchange">,
) {
  yield* canDraft;
  const { id, inspection, items, once, seen } = input;
  const request = yield* hash("exchange", JSON.stringify([id, inspection, items, seen]));
  return yield* recordedAfter({
    evidence: claimEvidence(once, request),
    repeat: Effect.map(exchangeMade(once), (replacement) => ({ id: replacement })),
    prepare: Effect.gen(function* () {
      const checked = yield* review(input);
      return checked.shown.seen === seen ? checked : yield* orderChanged;
    }),
    perform: Effect.fnUntraced(function* (checked) {
      const current = yield* exchangeTerms(input);
      if (
        !Equal.equals(current.terms, checked.terms) ||
        !unexpired(checked.taxed.terms.calculator, yield* Clock.currentTimeMillis)
      )
        return yield* orderChanged;
      yield* claimReturn(id, inspection, "exchange");
      if (checked.refund)
        yield* reserveExchangeRefund(id, inspection, -current.difference, once, checked.refund);
      const replacement = yield* createOrder(current, checked.taxed, seen, {
        ...(yield* claimFields(id, once, request)),
        inspection,
      });
      return { id: replacement };
    }),
  });
});
