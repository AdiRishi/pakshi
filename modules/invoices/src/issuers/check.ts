import { readPlace } from "@repo/addresses";
import { countries, placeForm } from "@repo/addresses/world";
import type { Said } from "@repo/definition/texts";
import { Call, Database, staffReader, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Issuer, Kind } from "../contract/index.ts";
import { isKnown, rulesOf } from "../rules/countries.ts";
import { numberOf } from "../rules/series.ts";
import { forStaff } from "../texts/staff/index.ts";
import { todayOf } from "../today.ts";
import { canMeet, prefixFor } from "./series.ts";

const formats = { invoice: "invoiceFormat", credit_note: "creditFormat" } as const;
export const kinds = ["invoice", "credit_note"] as const;
/** So many documents of one tax year have to fit into the length that the law allows. */
const sixDigits = 999_999;

const wrong = (field: keyof Issuer, says: Said) =>
  staffRefusal("invalid", says, { fields: [field] });

export const checkNumbers = Effect.fnUntraced(function* (
  issuer: Issuer,
  kind: Kind,
  prefix: string,
  next: number,
) {
  const { number: rule } = rulesOf(issuer.place.country);
  if (!rule) return;
  if (!rule.letters.test(prefix))
    return yield* wrong(formats[kind], forStaff.said("issuer.letters"));
  const last = numberOf(prefix, Math.max(next, sixDigits), issuer.width);
  if (last.length > rule.length)
    return yield* wrong(
      formats[kind],
      forStaff.said("issuer.tooLong", { count: rule.length, example: last }),
    );
});

/** Buyers have the documents of those who issue no more, so their numbers are taken too. */
const checkSeries = Effect.fnUntraced(function* (issuer: Issuer, kind: Kind) {
  const { sql } = yield* Database;
  const prefix = prefixFor(issuer, kind, yield* todayOf(issuer));
  const [used] = yield* sql`SELECT 1 FROM invoices_series
    WHERE prefix = ${prefix} AND (issuer_id <> ${issuer.id} OR kind <> ${kind})`;
  if (used) return yield* wrong(formats[kind], forStaff.said("issuer.numbersTaken"));
});

const checkTaxNumber = Effect.fnUntraced(function* ({ place, taxNumber, collects }: Issuer) {
  const { name, example, pattern, isNeeded, regionOf } = rulesOf(place.country).taxNumber;
  const typed = taxNumber.replaceAll(/\s/gu, "");
  const { payments } = (yield* Call).release.definition;
  if (typed === "") {
    if (isNeeded && (payments?.tax || collects.length))
      return yield* wrong("taxNumber", forStaff.said("issuer.needsTaxNumber", { name }));
    return;
  }
  if (pattern && !pattern.test(typed))
    return yield* wrong(
      "taxNumber",
      forStaff.said("issuer.taxNumber", { name, example: example ?? "" }),
    );
  const region = regionOf?.(typed);
  if (!regionOf || region === place.region) return;
  const regions = placeForm(place.country, yield* staffReader)?.regions ?? [];
  const nameOf = (code: string | undefined) =>
    regions.find((one) => one.code === code)?.name ?? typed.slice(0, 2);
  return yield* wrong(
    "taxNumber",
    forStaff.said("issuer.otherRegion", {
      name,
      region: nameOf(region),
      place: nameOf(place.region),
    }),
  );
});

export const isTimeZone = (name: string) => {
  try {
    return Boolean(new Intl.DateTimeFormat("en", { timeZone: name }));
  } catch {
    return false;
  }
};

export const checkIssuer = Effect.fnUntraced(function* (issuer: Issuer, others: readonly Issuer[]) {
  const { place, collects, otherNumbers } = issuer;
  const isCountry = (code: string) => countries.includes(code);
  if (!issuer.legalName) return yield* wrong("legalName", forStaff.said("issuer.name"));
  const form = placeForm(place.country, yield* staffReader);
  if (!form) return yield* wrong("place", forStaff.said("issuer.country"));
  const normalized = readPlace(form, place);
  if (Object.keys(normalized.mistakes).length)
    return yield* wrong("place", forStaff.said("issuer.address"));
  const checked = { ...issuer, place: normalized.place };
  yield* checkTaxNumber(checked);
  const rules = rulesOf(place.country);
  const missing = rules.otherNumbers.find(
    ({ name, isNeeded }) => isNeeded && !otherNumbers.some((one) => one.name === name),
  );
  if (missing)
    return yield* wrong(
      "otherNumbers",
      forStaff.said("issuer.needsNumber", { name: missing.name }),
    );
  if (!isTimeZone(issuer.timeZone)) return yield* wrong("timeZone", forStaff.said("issuer.zone"));
  if (issuer.yearStarts < 1 || issuer.yearStarts > 12)
    return yield* wrong("yearStarts", forStaff.said("issuer.month"));
  if (issuer.width < 1 || issuer.width > 10)
    return yield* wrong("width", forStaff.said("issuer.width"));
  const least = isKnown(place.country) ? rules.keepsFor : 1;
  if (issuer.keepsFor < least)
    return yield* wrong("keepsFor", forStaff.said("issuer.keeps", { count: least }));
  if (new Set(collects.map((one) => one.place)).size < collects.length)
    return yield* wrong("collects", forStaff.said("issuer.placeTwice"));
  if (!collects.every((one) => isCountry(one.place.slice(0, 2)) && isCountry(one.ratesOf.country)))
    return yield* wrong("collects", forStaff.said("issuer.placeUnknown"));

  for (const { goodsUpTo } of collects) {
    if (!goodsUpTo) continue;
    const [amount, currency] = goodsUpTo.$money;
    if (amount <= 0 || !Intl.supportedValuesOf("currency").includes(currency))
      return yield* wrong("collects", forStaff.said("issuer.goodsUpTo"));
  }

  const theirs = others.flatMap((one) => [one.invoiceFormat, one.creditFormat]);
  const isTaken = (format: string) => theirs.some((one) => canMeet(one, format));
  if (canMeet(issuer.creditFormat, issuer.invoiceFormat) || isTaken(issuer.creditFormat))
    return yield* wrong("creditFormat", forStaff.said("issuer.numbersTaken"));
  if (isTaken(issuer.invoiceFormat))
    return yield* wrong("invoiceFormat", forStaff.said("issuer.numbersTaken"));
  for (const kind of kinds) yield* checkSeries(issuer, kind);
  return checked;
});
