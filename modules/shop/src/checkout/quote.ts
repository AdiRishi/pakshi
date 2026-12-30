import type { Place } from "@repo/addresses";
import { shares, taxTotal } from "@repo/invoices/rules";
import { hash } from "@repo/module/runtime";
import { checkKeys } from "@repo/payments";
import * as Effect from "effect/Effect";

import { priceCart, readCart } from "../cart/read.ts";
import { readSelection, type Selection } from "../cart/selection.ts";
import type { Postage } from "../contract/couriers.ts";
import type { TaxTerms } from "../contract/taxes.ts";
import { quotePostage } from "../delivery/postage.ts";
import { waysTo } from "../delivery/ways.ts";
import type { OrderRow } from "../orders/rows.ts";
import type { LineTax } from "../rules/tax.ts";
import { taxFactsOf, taxNow } from "../tax/at-checkout.ts";
import { cashSettings, withCash } from "./cash.ts";
import { depositFor } from "./deposit.ts";
import { differencesIn } from "./differences.ts";

// Completing an address or crossing midnight only needs consent if the offer changes.
const agreedTax = ({ calculator, seller, registration }: typeof TaxTerms.Type) => ({
  calculator,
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

export const localQuote = Effect.fnUntraced(function* (
  owner: string | Selection,
  { language, id }: Pick<OrderRow, "language" | "id">,
  to: Place,
  postage: readonly Postage[] = [],
) {
  const cart = yield* typeof owner === "string"
    ? readCart(owner, language)
    : readSelection(owner, language);
  const { currency, market } = cart;
  const {
    things,
    code,
    lines,
    discount,
    total: worth,
  } = yield* priceCart(cart, typeof owner === "string" ? undefined : owner.accountId);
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
  const goods = things.map(({ variant, price, quantity }, index) => ({
    isGoods: true,
    kind: facts.get(variant)?.kind ?? null,
    quantity,
    amount: price * quantity,
    value: lines[index] ?? 0,
  }));
  const tax = yield* taxNow(currency);
  const { ways, ...found } = yield* waysTo(to, { things, worth, market }, language, postage);
  const settings = yield* cashSettings(currency);
  const extra = (value: number) => ({
    isGoods: false,
    kind: null,
    quantity: 1,
    amount: value,
    value,
  });
  const taxed = ways.flatMap((way) => {
    const destination = way.collects ? (way.location?.address ?? null) : to;
    const delivery = extra(way.price);
    const priced = tax.of([...goods, delivery], destination);
    if (!priced) return [];
    const cash = way.postage ? null : withCash(settings, worth, way);
    if (!cash) return [{ ...way, ...priced, cash: null }];
    // Whole-unit rounding discounts the goods before tax. The fee follows the delivery rate.
    const off = shares(cash.odd, lines);
    const rounded = goods.map((line, i) => ({ ...line, value: line.value - (off[i] ?? 0) }));
    const fee = cash.fee ? [extra(cash.fee)] : [];
    const atDoor = tax.of([...rounded, delivery, ...fee], destination);
    return [
      {
        ...way,
        ...priced,
        cash: atDoor && { ...cash, lines: rounded.map(({ value }) => value), ...atDoor },
      },
    ];
  });
  const depositOn = typeof owner === "string" ? yield* depositFor(currency) : () => owner.deposit;
  const deliveries = yield* Effect.forEach(
    taxed,
    Effect.fnUntraced(function* (way) {
      const total = worth + way.price;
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
      const deposit = depositOn(total);
      const seen = yield* hash(
        shared,
        "online",
        JSON.stringify([agreedTax(way.terms), way.taxes, deposit]),
      );
      const { cash } = way;
      const atDoor = cash && {
        ...cash,
        tax: includedTax(cash.taxes),
        seen: yield* hash(
          shared,
          "cash",
          JSON.stringify({ ...cash, terms: agreedTax(cash.terms) }),
        ),
      };
      return { ...way, total, deposit, seen, tax: includedTax(way.taxes), cash: atDoor };
    }),
  );
  const differences = differencesIn(cart);
  return {
    owner,
    to,
    order: cart.order,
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
    missingTax: ways.length > taxed.length && (!taxed.length || ways.some((way) => !way.collects)),
    ...found,
    issuer: tax.issuer,
    facts,
  };
});
// A courier may issue a new offer ID for the same terms. Refresh before payment and recheck its route locally.
export const quoteFor = Effect.fnUntraced(function* (
  owner: string | Selection,
  order: Pick<OrderRow, "language" | "id">,
  to: Place,
) {
  const local = yield* localQuote(owner, order, to);
  const rates = yield* Effect.forEach(local.pending, quotePostage, { concurrency: 3 });
  const postage = rates.filter((one) => one !== null);
  const quote = postage.length ? yield* localQuote(owner, order, to, postage) : local;
  const online = yield* hasKeys(quote.currency);
  const deliveries = online
    ? quote.deliveries
    : quote.deliveries.filter((way) => way.cash || way.total === 0);
  return { ...quote, online, deliveries };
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
