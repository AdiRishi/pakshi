import type { Place } from "@repo/addresses";
import { countries, placeForm } from "@repo/addresses/world";
import type { Reader } from "@repo/definition/texts";
import { invoices } from "@repo/invoices/contract";
import { ask, Call } from "@repo/module/runtime";
import { formParts, html } from "@repo/pages";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { forVisitors } from "../texts/index.ts";

/**
 * Where the business is, if the tax of a payment depends on where the buyer is and nobody has said
 * that yet. `null` if nobody has to ask.
 */
export const homeToCompare = Effect.fnUntraced(function* ({
  goods,
  price,
  buyerPlace,
}: Pick<Payment, "goods" | "price" | "buyerPlace">) {
  const { payments } = (yield* Call).release.definition;
  if (!payments?.tax || goods !== null || price === 0) return null;
  const home = yield* ask(invoices, "needs_place", {});
  if (!home || (buyerPlace && (buyerPlace.country !== home.country || buyerPlace.region)))
    return null;
  return home.country;
});

/** What the buyer chose, as the form sends it. */
export interface TypedPlace {
  readonly country: string;
  readonly region: string;
}

/** Where this account said that it is, the last time. */
export const lastPlace = Effect.fnUntraced(function* ({ accountId }: Pick<Payment, "accountId">) {
  if (accountId === null) return null;
  const { sql, payments } = yield* Books;
  const { items } = yield* payments.page(
    sql`account_id = ${accountId} AND buyer_place IS NOT NULL`,
    1,
  );
  return items[0]?.buyerPlace ?? null;
});

/** Asks for the country, and for the region of buyers in the country of the business. */
export function placeFields(home: string, reader: Reader, typed: TypedPlace, error?: string) {
  const say = forVisitors.in(reader);
  const { select } = formParts(reader);
  const names = new Intl.DisplayNames(reader.locale, { type: "region" });
  const nameOf = (country: string) => names.of(country) ?? country;
  const { compare } = new Intl.Collator(reader.locale);
  const form = placeForm(home, reader);
  return html`${select({
    name: "country",
    label: say("country"),
    value: typed.country || home,
    options: countries
      .map((value) => ({ value, label: nameOf(value) }))
      .toSorted((one, other) => compare(one.label, other.label)),
    attributes: { autocomplete: "country" },
  })}
  ${select({
    name: "region",
    label: say("regionIn", { region: form?.labels.region ?? "", country: nameOf(home) }),
    help: say("regionWhy"),
    value: typed.region,
    options: (form?.regions ?? []).map(({ code, name }) => ({ value: code, label: name })),
    attributes: { autocomplete: "address-level1" },
    ...(error !== undefined && { error }),
  })}`;
}

/** The place that the buyer chose. `null` if it isn't enough for the tax. */
export function readTypedPlace(home: string, { country, region }: TypedPlace, reader: Reader) {
  const place: Place = { line1: "", line2: "", city: "", region: "", postcode: "", country };
  if (!countries.includes(country)) return null;
  if (country !== home) return place;
  const known = placeForm(home, reader)?.regions.some(({ code }) => code === region);
  return known ? { ...place, region } : null;
}
