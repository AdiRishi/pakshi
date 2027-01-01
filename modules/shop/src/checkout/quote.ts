import type { Place } from "@repo/addresses";
import { exact, shares, sumOf } from "@repo/definition/numbers/server";
import { taxTotal } from "@repo/invoices/amounts";
import { hash } from "@repo/module/runtime";
import { checkKeys } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { priceCart, readCart } from "../cart/read.ts";
import { readSelection, type Selection } from "../cart/selection.ts";
import type { Postage } from "../contract/couriers.ts";
import type { TaxTerms } from "../contract/taxes.ts";
import { quotePostage } from "../delivery/postage.ts";
import { waysTo } from "../delivery/ways.ts";
import type { OrderRow } from "../orders/rows.ts";
import type { LineTax } from "../rules/tax.ts";
import {
  agreedCalculator,
  chargeForTax,
  goodsForTax,
  quoteTax,
  taxFactsOf,
  taxNow,
  unexpired,
} from "../tax/at-checkout.ts";
import { cashSettings, withCash } from "./cash.ts";
import { depositFor } from "./deposit.ts";
import { differencesIn } from "./differences.ts";

// A provider may use the full address or date even when the resulting amount stays the same.
const agreedTax = ({
  calculator,
  seller,
  registration,
  quotedAddress,
  on,
}: typeof TaxTerms.Type) => ({
  calculator: agreedCalculator(calculator),
  ...(quotedAddress && { quotedAddress, on }),
  seller,
  registration,
});

const includedTax = (lines: readonly LineTax[]) => {
  const taxes = lines.flatMap((line) => line.taxes);
  return taxes.length ? taxTotal(taxes) : null;
};

export const hasKeys = (currency: string) =>
  checkKeys(currency).pipe(
    Effect.as(true),
    Effect.catchTag("Refusal", () => Effect.succeed(false)),
  );

const routes = Effect.fnUntraced(function* (
  owner: string | Selection,
  { language }: Pick<OrderRow, "language">,
  to: Place,
  postage: readonly Postage[] = [],
) {
  const cart = yield* typeof owner === "string"
    ? readCart(owner, language)
    : readSelection(owner, language);
  const priced = yield* priceCart(cart, typeof owner === "string" ? undefined : owner.accountId);
  const sent = { things: priced.things, worth: priced.total, market: cart.market };
  const { ways, ...found } = yield* waysTo(to, sent, language, postage);
  return { owner, to, cart, priced, ways, found };
});

const options = Effect.fnUntraced(function* (
  id: string,
  { owner, to, cart, priced, ways }: Effect.Success<ReturnType<typeof routes>>,
  selected?: string,
) {
  const { currency, market } = cart;
  const { things, code, lines, total: worth } = priced;
  const bought = things.map(({ variant, price, list, quantity, note, comesOn, waiting }, index) => [
    list,
    variant,
    note,
    price,
    quantity,
    comesOn,
    waiting,
    lines[index],
  ]);
  const requested = cart.lines.map(({ variant, quantity, note }) => [variant, quantity, note]);
  const terms = [market.id, currency, requested, bought, code.name, code.promotionId, code.takes];
  const facts = yield* taxFactsOf(things.map(({ variant }) => variant));
  const goods = goodsForTax(things, lines, facts);
  const tax = yield* taxNow(currency);
  const settings = yield* cashSettings(currency);
  const depositOn = typeof owner === "string" ? yield* depositFor(currency) : () => owner.deposit;
  const available = selected === undefined ? ways : ways.filter(({ id }) => id === selected);
  const choices = available.map((way) => {
    const destination = way.collects ? (way.location?.address ?? null) : to;
    const delivery = chargeForTax("delivery", way.price);
    const total = sumOf([worth, way.price]);
    const shared = JSON.stringify([
      id,
      terms,
      way.id,
      way.collects,
      way.name,
      way.help,
      way.location,
      way.postage && [way.postage.request, way.postage.price, way.postage.days],
      tax.issuer,
      things.map(({ variant }) => facts.get(variant)),
      total,
    ]);
    const online = {
      deposit: depositOn(total),
      tax: tax.inputs([...goods, delivery], destination),
    };
    const cash = way.postage ? null : withCash(settings, worth, way);
    const choice = { way, total, shared, online };
    if (!cash) return { ...choice, cash: null };
    // Whole-unit rounding discounts the goods before tax. The fee follows the delivery rate.
    const off = shares(cash.odd, lines);
    const rounded = goods.map((line, i) => ({
      ...line,
      value: exact(line.value).minus(off[i] ?? 0).units,
    }));
    const fee = cash.fee ? [chargeForTax("fee", cash.fee)] : [];
    const atDoor = tax.inputs([...rounded, delivery, ...fee], destination);
    return {
      ...choice,
      cash: { price: { ...cash, lines: rounded.map(({ value }) => value) }, tax: atDoor },
    };
  });
  return { choices, issuer: tax.issuer, facts };
});

export const stillOffered = Effect.fnUntraced(function* (
  { owner, to, country }: Quote,
  order: Pick<OrderRow, "language" | "id">,
  delivery: Way,
  payBy: OrderRow["pay_by"],
) {
  const local = yield* routes(owner, order, to, delivery.postage ? [delivery.postage] : []);
  if (local.cart.order !== order.id || !local.cart.market.countries.includes(country)) return false;
  const {
    choices: [current],
  } = yield* options(order.id, local, delivery.id);
  const selected = payBy === "cash" ? delivery.cash : delivery;
  return (
    current?.shared === delivery.shared &&
    !!selected &&
    Equal.equals(current[payBy], selected.inputs) &&
    unexpired(selected.terms.calculator, yield* Clock.currentTimeMillis)
  );
});

// A courier may issue a new offer ID for the same terms. Refresh before payment and recheck its route locally.
export const quoteFor = Effect.fnUntraced(function* (
  owner: string | Selection,
  order: Pick<OrderRow, "language" | "id">,
  to: Place,
) {
  const local = yield* routes(owner, order, to);
  const rates = yield* Effect.forEach(local.found.pending, quotePostage, { concurrency: 3 });
  const postage = rates.filter((one) => one !== null);
  const routed = postage.length ? yield* routes(owner, order, to, postage) : local;
  const { choices, issuer, facts } = yield* options(order.id, routed);
  const taxed = [];
  let needsAddress = false;
  for (const { way, total, shared, online, cash } of choices) {
    if (!way.collects && online.tax.kind === "whole_address") needsAddress = true;
    const priced = yield* quoteTax(online.tax);
    if (!priced) continue;
    const { deposit } = online;
    const seen = yield* hash(
      shared,
      "online",
      JSON.stringify([agreedTax(priced.terms), priced.taxes, deposit]),
    );
    const atDoor = cash && (yield* quoteTax(cash.tax));
    const payment = cash && atDoor && { ...cash.price, ...atDoor };
    taxed.push({
      ...way,
      ...priced,
      total,
      deposit,
      seen,
      shared,
      inputs: online,
      tax: includedTax(priced.taxes),
      cash: payment && {
        ...payment,
        inputs: cash,
        tax: includedTax(payment.taxes),
        seen: yield* hash(
          shared,
          "cash",
          JSON.stringify({ ...payment, terms: agreedTax(payment.terms) }),
        ),
      },
    });
  }
  const missingTax =
    choices.length > taxed.length && (!taxed.length || choices.some(({ way }) => !way.collects));
  const { cart, priced, found } = routed;
  const { currency, market } = cart;
  const { things, code, lines, discount } = priced;
  const online = yield* hasKeys(currency);
  const deliveries = online ? taxed : taxed.filter((way) => way.cash || way.total === 0);
  const differences = differencesIn(cart);
  return {
    owner,
    to,
    currency,
    market,
    country: to.country,
    things,
    code,
    lines,
    discount,
    differences,
    requiresAcceptance: differences.length > 0 || code.problem !== null,
    deliveries,
    missingTax: missingTax && !needsAddress,
    ...found,
    asksForPlace: found.asksForPlace || needsAddress,
    issuer,
    facts,
    online,
  };
});

export type Quote = Effect.Success<ReturnType<typeof quoteFor>>;

// A changed quote still needs consent after the buyer refreshes the address.
const reviewPrefix = "review_";
export const needsReview = (seen: string) => seen.startsWith(reviewPrefix);
export const reviewMark = (seen: string) =>
  Effect.map(hash("review", seen), (mark) => reviewPrefix + mark);

export const displayQuote = Effect.fnUntraced(function* (quote: Quote) {
  if (!quote.requiresAcceptance) return quote;
  const deliveries = yield* Effect.forEach(
    quote.deliveries,
    Effect.fnUntraced(function* (way) {
      return {
        ...way,
        seen: yield* reviewMark(way.seen),
        cash: way.cash && { ...way.cash, seen: yield* reviewMark(way.cash.seen) },
      };
    }),
  );
  return { ...quote, deliveries };
});

export const offers = ({ deliveries }: Quote, seen: string) =>
  deliveries.some((way) => way.seen === seen || way.cash?.seen === seen);

/**
 * How the order goes to the buyer: as they said, or else with the cheapest way that brings it. So the
 * page has the whole price from the start. `undefined` if nothing goes there.
 */
export const deliveryOf = ({ deliveries }: Quote, chosen: string) =>
  deliveries.find(({ id }) => id === chosen) ??
  deliveries.find(({ collects }) => !collects) ??
  deliveries[0];

type Way = Quote["deliveries"][number];

/** How the buyer pays: as they said if they can, and else in the way that there is. */
export const payByOf = ({ online }: Quote, { cash }: Way, chosen: string) =>
  cash && (chosen === "cash" || !online) ? "cash" : "online";
