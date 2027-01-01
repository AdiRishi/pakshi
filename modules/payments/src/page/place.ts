import {
  autoComplete,
  type Place,
  type PlaceMistakes,
  type PlacePart,
  readPlace,
} from "@repo/addresses";
import { countries, placeForm } from "@repo/addresses/world";
import type { Reader } from "@repo/definition/texts";
import { invoices } from "@repo/invoices/contract";
import { ask } from "@repo/module/runtime";
import { formParts, html } from "@repo/pages";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { forVisitors } from "../texts/index.ts";

/** What the buyer still has to say before they pay, and the country where the business is. */
export interface Missing {
  readonly country: string;
  /** For the tax. It counts for buyers in the same country. */
  readonly region: boolean;
  /** For the invoice. They can leave it out if they say so. */
  readonly address: boolean;
  readonly name: boolean;
}

/** The information still needed for the supply or a personal invoice, and who can choose a company. */
export const invoiceQuestions = Effect.fnUntraced(function* ({
  tax,
  price,
  buyerName,
  buyerPlace,
  billing,
  subscriptionId,
}: Payment) {
  const asked = tax && price > 0 ? yield* ask(invoices, "needs_place", {}) : null;
  if (!asked) return { missing: null, companyCountry: null };
  const { country } = asked;
  const isElsewhere = buyerPlace !== null && buyerPlace.country !== country;
  const missing: Missing = {
    country,
    region: asked.region && !isElsewhere && !buyerPlace?.region,
    address: asked.address && !billing && !buyerPlace?.line1,
    name: asked.address && !billing && !buyerName,
  };
  return {
    missing: missing.region || missing.address || missing.name ? missing : null,
    companyCountry: billing || subscriptionId !== null ? null : country,
  };
});

/** What the buyer wrote and chose, as the form sends it. */
export interface TypedPlace extends Place {
  readonly name: string;
  /** They would rather not say their address. */
  readonly withheld: boolean;
}

export type TypedMistakes = PlaceMistakes & { readonly name?: string };

const nowhere = { line1: "", line2: "", city: "", region: "", postcode: "" };

/** Where this account said that it is, the last time. */
export const lastPlace = Effect.fnUntraced(function* ({ accountId }: Pick<Payment, "accountId">) {
  if (accountId === null) return null;
  const { sql, payments } = yield* Books;
  const [last] = yield* payments.latest(
    sql`account_id = ${accountId} AND buyer_place IS NOT NULL`,
    1,
  );
  return last?.buyerPlace ?? null;
});

/** The form before the buyer has written anything. */
export const typedBefore = (country: string, last: Place | null): TypedPlace => ({
  ...nowhere,
  country,
  ...last,
  name: "",
  withheld: false,
});

/** Asks for what is missing. The labels of an address are those of the country of the business. */
export function placeFields(
  missing: Missing,
  reader: Reader,
  typed: TypedPlace,
  mistakes: TypedMistakes,
) {
  const say = forVisitors.in(reader);
  const { checkbox, input, select } = formParts(reader);
  const names = new Intl.DisplayNames(reader.locale, { type: "region" });
  const nameOf = (country: string) => names.of(country) ?? country;
  const { compare } = new Intl.Collator(reader.locale);
  const form = placeForm(missing.country, reader);
  const write = (part: PlacePart) =>
    input({
      name: part,
      label: form?.labels[part] ?? "",
      value: typed[part],
      optional: part === "line2",
      error: mistakes[part],
      attributes: { autocomplete: autoComplete[part] },
    });
  const parts = form?.rows.flat().filter((part) => part !== "region") ?? [];
  return html`${
    missing.name &&
    input({
      name: "name",
      label: say("name"),
      help: say("nameWhy"),
      value: typed.name,
      error: mistakes.name,
      attributes: { autocomplete: "name" },
    })
  }
  ${
    (missing.region || missing.address) &&
    select({
      name: "country",
      label: say("country"),
      value: typed.country,
      options: countries
        .map((value) => ({ value, label: nameOf(value) }))
        .toSorted((one, other) => compare(one.label, other.label)),
      attributes: { autocomplete: "country" },
    })
  }
  ${
    missing.region &&
    select({
      name: "region",
      label: say("regionIn", {
        region: form?.labels.region ?? "",
        country: nameOf(missing.country),
      }),
      help: say("regionWhy"),
      value: typed.region,
      options: (form?.regions ?? []).map(({ code, name }) => ({ value: code, label: name })),
      attributes: { autocomplete: "address-level1" },
      error: mistakes.region,
    })
  }
  ${
    missing.address &&
    html`${parts.map(write)}
    ${checkbox({
      name: "withheld",
      label: say("withhold"),
      help: say("withholdWhy"),
      checked: typed.withheld,
    })}`
  }`;
}

/** What the buyer said, with what is wrong with it. `known` is what somebody had said before. */
export function readTyped(
  missing: Missing,
  typed: TypedPlace,
  known: Pick<Payment, "buyerName" | "buyerPlace">,
  reader: Reader,
) {
  const say = forVisitors.in(reader);
  const name = missing.name ? typed.name.trim() : known.buyerName;
  const unnamed = name === "" ? { name: say("nameMissing") } : {};
  if (!missing.region && !missing.address)
    return { name, place: known.buyerPlace, mistakes: unnamed };

  const form = placeForm(typed.country, reader);
  if (!form) return { name, place: null, mistakes: { ...unnamed, region: say("regionMissing") } };
  const { place, mistakes } = readPlace(form, typed);
  if (missing.region) {
    const isHere = typed.country === missing.country;
    const isKnown = form.regions.some(({ code }) => code === place.region);
    return {
      name,
      place: { ...nowhere, country: typed.country, region: isHere ? place.region : "" },
      mistakes: isHere && !isKnown ? { ...unnamed, region: say("regionMissing") } : unnamed,
    };
  }
  if (typed.withheld)
    return { name, place: { ...nowhere, country: typed.country }, mistakes: unnamed };
  // Nobody was asked for the region of a country abroad.
  const { region: _, ...wrong } = mistakes;
  return { name, place, mistakes: { ...unnamed, ...wrong } };
}
