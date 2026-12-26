import { countries } from "@repo/addresses/world";
import type { Said } from "@repo/definition/texts";
import { Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Issuer, Kind } from "../contract/index.ts";
import { isKnown, rulesOf } from "../rules/countries.ts";
import { numberOf } from "../rules/series.ts";
import { forStaff } from "../texts/staff/index.ts";
import { today } from "../today.ts";
import { prefixFor } from "./series.ts";

const formats = { invoice: "invoiceFormat", credit_note: "creditFormat" } as const;
const kinds = ["invoice", "credit_note"] as const;

const wrong = (field: keyof Issuer, says: Said) =>
  staffRefusal("invalid", says, { fields: [field] });

const checkFormat = Effect.fnUntraced(function* (issuer: Issuer, kind: Kind, day: string) {
  const { sql } = yield* Database;
  const prefix = prefixFor(issuer, kind, day);
  const { number: rule } = rulesOf(issuer.place.country);
  const field = formats[kind];
  if (rule && !rule.letters.test(prefix))
    return yield* wrong(field, forStaff.said("issuer.letters"));
  if (rule && numberOf(prefix, 1, issuer.width).length > rule.length)
    return yield* wrong(
      field,
      forStaff.said("issuer.tooLong", {
        count: rule.length,
        example: numberOf(prefix, 1, issuer.width),
      }),
    );
  // Also of somebody who issues no more, because buyers have those documents.
  const [used] = yield* sql`SELECT 1 FROM invoices_series
    WHERE prefix = ${prefix} AND (issuer_id <> ${issuer.id} OR kind <> ${kind})`;
  if (used) return yield* wrong(field, forStaff.said("issuer.numbersTaken"));
});

/** Refuses an issuer whose documents nobody could accept, while staff still look at the form. */
export const checkIssuer = Effect.fnUntraced(function* (issuer: Issuer, others: readonly Issuer[]) {
  const { place, collects } = issuer;
  const isCountry = (code: string) => countries.includes(code);
  if (!issuer.legalName) return yield* wrong("legalName", forStaff.said("issuer.name"));
  if (!isCountry(place.country)) return yield* wrong("place", forStaff.said("issuer.country"));
  if (!place.line1 || !place.city) return yield* wrong("place", forStaff.said("issuer.address"));
  if (issuer.yearStarts < 1 || issuer.yearStarts > 12)
    return yield* wrong("yearStarts", forStaff.said("issuer.month"));
  if (issuer.width < 1 || issuer.width > 10)
    return yield* wrong("width", forStaff.said("issuer.width"));
  const { keepsFor, taxNumber } = rulesOf(place.country);
  const typed = issuer.taxNumber.replaceAll(/\s/gu, "");
  if (typed !== "" && taxNumber.pattern && !taxNumber.pattern.test(typed))
    return yield* wrong(
      "taxNumber",
      forStaff.said("issuer.taxNumber", {
        name: taxNumber.name,
        example: taxNumber.example ?? "",
      }),
    );
  const least = isKnown(place.country) ? keepsFor : 1;
  if (issuer.keepsFor < least)
    return yield* wrong("keepsFor", forStaff.said("issuer.keeps", { count: least }));
  if (new Set(collects.map((one) => one.place)).size < collects.length)
    return yield* wrong("collects", forStaff.said("issuer.placeTwice"));
  if (!collects.every((one) => isCountry(one.place.slice(0, 2)) && isCountry(one.ratesOf.country)))
    return yield* wrong("collects", forStaff.said("issuer.placeUnknown"));

  const theirs = others.flatMap((one) => [one.invoiceFormat, one.creditFormat]);
  if (issuer.creditFormat === issuer.invoiceFormat || theirs.includes(issuer.creditFormat))
    return yield* wrong("creditFormat", forStaff.said("issuer.numbersTaken"));
  if (theirs.includes(issuer.invoiceFormat))
    return yield* wrong("invoiceFormat", forStaff.said("issuer.numbersTaken"));
  const day = yield* today;
  for (const kind of kinds) yield* checkFormat(issuer, kind, day);
});
