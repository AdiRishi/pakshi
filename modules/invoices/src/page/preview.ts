import { countries } from "@repo/addresses/world";
import type { InputOf } from "@repo/module/contract";
import { Call, readerFor, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Document, invoices, Kind } from "../contract/index.ts";
import { tidy } from "../issuers/operations.ts";
import { prefixFor } from "../issuers/series.ts";
import { documentLine, totalsOf } from "../rules/documents.ts";
import { inRegion } from "../rules/regions.ts";
import { numberOf } from "../rules/series.ts";
import { forVisitors } from "../texts/index.ts";
import { forStaff } from "../texts/staff/index.ts";
import { today } from "../today.ts";
import { drawPage } from "./page.ts";

const hundred = 10_000;

/** An invoice for one thing at 100, with the tax of the site, in its main language. */
export const previewIssuer = Effect.fnUntraced(function* ({
  issuer: form,
  next,
}: InputOf<typeof invoices, "preview">) {
  const { languages, payments } = (yield* Call).release.definition;
  const issuer = tidy(form);
  const { place } = issuer;
  if (!countries.includes(place.country))
    return yield* staffRefusal("invalid", forStaff.said("issuer.country"), { fields: ["place"] });
  const [language] = languages;
  const say = forVisitors.in(yield* readerFor(language));
  const day = yield* today;
  const tax = payments?.tax;
  const ppm = Math.round((tax?.percent ?? 0) * 10_000);
  const line = documentLine(
    {
      source: "example",
      title: say("example.title"),
      detail: "",
      code: null,
      unit: null,
      unitNet: hundred,
      noTax: tax ? null : "not_registered",
      isDiscounted: false,
    },
    {
      units: 1,
      value: hundred,
      taxes: tax
        ? [{ name: tax.name, ppm, of: ppm, base: hundred, amount: Math.round(ppm / 100) }]
        : [],
    },
    false,
  );
  const lines = [inRegion(line, place, place)];
  const numberFor = (kind: Kind) =>
    numberOf(prefixFor(issuer, kind, day), next[kind] ?? 1, issuer.width);
  const invoice = numberFor("invoice");
  const document: Document = {
    kind: "invoice",
    number: invoice,
    issuedOn: day,
    suppliedOn: day,
    currency: Object.keys(payments?.currencies ?? {})[0] ?? "EUR",
    language,
    seller: {
      legalName: issuer.legalName || say("example.seller"),
      place,
      taxNumberName: issuer.taxNumberName,
      taxNumber: issuer.taxNumber,
      otherNumbers: issuer.otherNumbers,
      footer: issuer.footer,
    },
    buyer: { name: say("example.buyer"), place: null, taxNumber: null },
    place: { country: place.country, region: place.region },
    corrects: [],
    lines,
    ...totalsOf(lines),
  };
  return { html: yield* drawPage(document, null), invoice, credit_note: numberFor("credit_note") };
});
