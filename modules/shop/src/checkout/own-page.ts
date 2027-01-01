import { autoComplete, isNumber, type PlaceForm } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { chooseLanguage } from "@repo/data";
import { exact } from "@repo/definition/numbers/server";
import { inEnglish, type Said, write } from "@repo/definition/texts";
import { wireMoney } from "@repo/definition/wire";
import { readBusinessBuyer, rulesOf } from "@repo/invoices/rules";
import { readerFor, Refusal, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";

import { explainCode } from "../cart/explain-code.ts";
import type { OpenedCheckout, ShopInput } from "../contract/index.ts";
import { amountOf } from "../rules/totals.ts";
import { forVisitors } from "../texts/index.ts";
import { fields, type Mistakes } from "./answers.ts";
import { tellDifference } from "./differences.ts";
import { type Draft, findCheckout, lookAt } from "./draft.ts";
import { nameOfCountry, sayNone, whyNone } from "./no-delivery.ts";
import { deliveryOf, displayQuote, payByOf } from "./quote.ts";
import { pageOf } from "./start.ts";
import { submitCheckout } from "./submit.ts";

/** The checkout in the language of the page, which the order then keeps. */
const open = Effect.fnUntraced(function* (secret: string, asked: string | null) {
  const { ended, draft } = yield* findCheckout(secret);
  const language = yield* chooseLanguage(asked);
  const mine: Draft | null = draft && { ...draft, order: { ...draft.order, language } };
  return { ended, draft: mine, reader: yield* readerFor(language) };
});

const partsOf = ({ rows, labels, needs, regions, postcode }: PlaceForm, mistakes: Mistakes) =>
  rows.flatMap((row) =>
    row.map((name) => ({
      name,
      label: labels[name],
      problem: mistakes[name] ?? null,
      required: needs.includes(name),
      isShort: row.length > 1,
      autoComplete: autoComplete[name],
      inputMode:
        name === "postcode" && postcode && isNumber(postcode)
          ? ("numeric" as const)
          : ("text" as const),
      choices:
        name === "region" ? regions.map(({ code, name: label }) => ({ value: code, label })) : [],
    })),
  );

export const openCheckout = Effect.fn("shop.open_checkout")(function* ({
  checkout,
  language,
  chosen,
  billingCountry,
  previousSeen,
  from,
}: ShopInput<"shop.open_checkout">) {
  const { ended, draft, reader } = yield* open(checkout, language);
  if (ended) return { ended: ended.href };
  if (!draft) return null;
  const {
    quote: current,
    typed,
    place,
    countries,
    mistakes,
  } = yield* lookAt(draft, {
    typed: chosen,
    previousSeen,
    // What was typed belongs to the country beside it, and what is known perhaps to the one before.
    fieldsOf: chosen.postcode === undefined ? undefined : chosen.country,
    from,
  });
  const quote = yield* displayQuote(current);
  const { things, code, currency, country } = quote;
  const billTo = billingCountry ?? typed.billing?.place.country ?? country;
  const form = quote.issuer === null ? null : placeForm(billTo, reader);
  const rules = form && rulesOf(form.country);
  const noDelivery = whyNone(quote);
  const selected = deliveryOf(quote, typed.delivery);
  const money = (amount: number) => wireMoney(amount, currency);

  const included = ({ taxes, tax }: Pick<(typeof quote.deliveries)[number], "taxes" | "tax">) => ({
    tax: tax === null ? null : money(tax),
    taxLines: taxes.map((line) => ({
      noTax: line.noTax,
      taxes: line.taxes.map(({ name, ppm, base, amount }) => ({
        name,
        ppm,
        base: money(base),
        amount: money(amount),
      })),
    })),
  });

  return {
    lines: things.map(({ title, options, image, quantity, waiting, comesOn, note, price }) => ({
      title,
      options,
      image,
      quantity,
      waiting,
      comesOn,
      note: note || null,
      total: money(amountOf({ price, quantity })),
    })),
    requiresAcceptance: quote.requiresAcceptance,
    changes: quote.differences.map((one) => tellDifference(one, forVisitors.in(reader), currency)),
    discount: code.takes && { code: code.name, amount: money(quote.discount) },
    codeProblem: code.problem && (yield* explainCode(code.problem, currency, reader)),
    countries: countries.map((one) => ({ value: one, label: nameOfCountry(one, reader) })),
    country,
    address: partsOf(place, mistakes),
    billing:
      form && rules
        ? {
            country: form.country,
            address: partsOf(form, {}),
            taxNumber: rules.taxNumber.name,
            otherNumbers: rules.otherNumbers.map(({ name, isNeeded }) => ({
              name,
              required: !!isNeeded,
            })),
          }
        : null,
    phoneRequired: place.needsPhone,
    online: quote.online,
    deliveries: quote.deliveries.map((way) => ({
      id: way.id,
      name: way.name,
      help: way.help,
      collects: way.collects,
      seen: way.seen,
      price: money(way.price),
      total: money(way.total),
      deposit: way.deposit === null ? null : money(way.deposit),
      balance: way.deposit === null ? null : money(exact(way.total).minus(way.deposit).units),
      ...included(way),
      cash: way.cash && {
        fee: money(way.cash.fee),
        rounding: money(way.cash.odd),
        total: money(way.cash.total),
        seen: way.cash.seen,
        ...included(way.cash),
      },
    })),
    deliveryId: selected?.id ?? null,
    payBy: selected ? payByOf(quote, selected, typed.payBy) : null,
    pakshiPage: new URL(pageOf(checkout), (yield* Site).address).href,
    noDelivery,
    noDeliveryMessage: noDelivery ? write(sayNone(quote, reader), reader) : null,
    taxProblem: noDelivery && quote.missingTax ? forVisitors.in(reader)("missingTax") : null,
    carrierProblem:
      noDelivery && quote.pending.length ? forVisitors.in(reader)("missingPostage") : null,
    notTaken: noDelivery === "not_taken" ? quote.notTaken : [],
    typed: { ...Struct.omit(typed, ["delivery", "payBy"]), country },
  } satisfies OpenedCheckout;
});

/** Shows the buyer the sentence of the checkout in place of a general one. */
const refuse = (code: Refusal["code"], says: Said) =>
  new Refusal({ code, message: inEnglish(says), says });

export const placeFromSite = Effect.fn("shop.place_order")(function* ({
  checkout,
  language,
  seen,
  acceptedChanges,
  typed,
}: ShopInput<"shop.place_order">) {
  const { ended, draft } = yield* open(checkout, language);
  if (ended) return { url: ended.href };
  if (!draft) return yield* refuse("not_found", forVisitors.said("lost"));
  const billing = typed.billing && readBusinessBuyer(typed.billing);
  if (typeof billing === "string")
    return yield* new Refusal({
      code: "invalid",
      message: billing,
      problems: [{ field: "billing", path: "billing", label: "billing", message: billing }],
    });
  const shown = yield* lookAt(draft, {
    typed: billing ? { ...typed, billing } : typed,
    from: null,
    fieldsOf: typed.country,
  });
  if (!shown.quote.things.length) return yield* refuse("condition", forVisitors.said("nothing"));
  const submitted = yield* submitCheckout(draft.order, shown, seen, acceptedChanges);
  if ("trouble" in submitted) return yield* refuse("condition", submitted.trouble);
  if ("url" in submitted) return { url: submitted.url.href };
  const { mistakes } = submitted;
  const problems = fields.flatMap((field) => {
    const message = mistakes[field];
    return message === undefined ? [] : [{ field, path: field, label: field, message }];
  });
  return yield* new Refusal({ code: "invalid", message: problems[0]?.message ?? "", problems });
});
