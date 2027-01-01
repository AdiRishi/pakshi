import { dayOf } from "@repo/definition/time";
import { newSecret } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import { Database, Jobs, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";

import { type Document, invoices, type Issuer } from "../contract/index.ts";
import { checkNumbers } from "../issuers/check.ts";
import { issuerAt, readFormerIssuers, readIssuers } from "../issuers/rows.ts";
import { takeNumber } from "../issuers/series.ts";
import { keepJob } from "../jobs.ts";
import { notifyAuthority } from "../keeping/fiscal.ts";
import { writeDocument } from "../page/write.ts";
import { findNamed, urlOf } from "../reading/named.ts";
import { rulesOf } from "../rules/countries.ts";
import { addsUp, totalsOf } from "../rules/documents.ts";
import { inRegion } from "../rules/regions.ts";
import { creditFor, sellerOf } from "./going-back.ts";
import { type Kept, saveKept } from "./kept.ts";
import { putOff, waitsForItsNumber } from "./owed.ts";

export type Asked = InputOf<typeof invoices, "issue">;

/** The business can have another number where the tax is due. */
const taxNumberAt = ({ collects, taxNumber }: Issuer, { country, region }: Document["place"]) =>
  [`${country}-${region}`, country]
    .map((place) => collects.find((one) => one.place === place))
    .find((one) => one !== undefined)?.taxNumber ?? taxNumber;

const yearsLater = (day: string, years: number) => {
  const date = Temporal.PlainDate.from(day);
  const anniversary = date.add({ years });
  // Keep 29 February through 28 February in a common year.
  return (anniversary.day === date.day ? anniversary : anniversary.add({ days: 1 })).toString();
};

const usualPlace = ({ buyer, customerRegion }: Asked, issuer: Issuer) => {
  const customer = buyer.kind === "individual" ? buyer.place : customerRegion;
  const { country, region } = (rulesOf(issuer.place.country).byRegion && customer) || issuer.place;
  return { country, region };
};

const partiesOf = (asked: Asked, issuer: Issuer) => {
  const place = asked.place ?? usualPlace(asked, issuer);
  if (asked.sale) return { seller: sellerOf(asked.sale), place };
  const { legalName, legalForm, taxNumberName, otherNumbers, footer } = issuer;
  const taxNumber = taxNumberAt(issuer, place);
  const seller = {
    legalName,
    legalForm,
    place: issuer.place,
    taxNumberName,
    taxNumber,
    otherNumbers,
    footer,
  };
  return { seller, place };
};

/** Use the caller's transaction. Corrections can link documents absent from the lines. */
export const write = Effect.fn("invoices.write")(function* (
  asked: Asked,
  { issuer, credit }: { issuer: Issuer; credit?: Effect.Success<ReturnType<typeof creditFor>> },
  issuedAt: number,
  others: Partial<Pick<Document, "corrects" | "replacedBy" | "seller" | "suppliedOn">> = {},
) {
  const { kind, currency, language, buyer, suppliedAt, once, source, sourceId } = asked;
  const issuedOn = dayOf(issuedAt, issuer.timeZone);
  const original = credit?.original.document;
  // A credit note must retain the original seller and tax jurisdiction.
  const { seller, place } = original ?? partiesOf(asked, issuer);
  let lines: Document["lines"] | { readonly back: number } = asked.lines;
  if (credit) lines = credit.lines;
  else {
    if ("back" in lines)
      return yield* new Refusal({ code: "invalid", message: "An invoice needs its own lines." });
    if (!asked.sale)
      lines = lines.map((line) => inRegion(line, (others.seller ?? seller).place, place));
  }
  const corrects = credit?.corrects ?? [];
  const { prefix, count, number } = yield* takeNumber(issuer, kind, issuedOn);
  yield* checkNumbers(issuer, kind, prefix, count);
  const sale = credit ?? asked.sale;
  const document: Document = {
    kind,
    number,
    issuedOn,
    suppliedOn: dayOf(suppliedAt, issuer.timeZone),
    currency,
    language,
    seller,
    buyer: original?.buyer ?? buyer,
    ...(sale?.calculation !== undefined && { calculation: sale.calculation }),
    ...(sale?.taxOn !== undefined && { taxOn: sale.taxOn }),
    ...(sale?.registration !== undefined && { registration: sale.registration }),
    ...(sale?.payment !== undefined && { payment: sale.payment }),
    ...(asked.reason && { reason: asked.reason }),
    place,
    corrects,
    ...others,
    lines,
    ...totalsOf(lines),
  };
  const kept: Kept = {
    id: crypto.randomUUID(),
    once,
    secret: newSecret(16),
    source,
    sourceId,
    ...(asked.sourceAttempt !== undefined && { sourceAttempt: asked.sourceAttempt }),
    issuer,
    prefix,
    count,
    issuedAt,
    keepUntil: yearsLater(issuedOn, issuer.keepsFor),
    document,
    written: writeDocument(document),
  };
  const { id } = kept;

  const authority = yield* notifyAuthority(kept);
  const fiscal = authority
    ? JSON.stringify({ status: "pending", authority, submission: id, at: issuedAt })
    : null;
  yield* saveKept(kept, { is_late: 0, fiscal, copy_bytes: null, pdf_bytes: null });
  const schedule = yield* (yield* Jobs).save(keepJob, { id, number }, { key: id });
  yield* schedule;
  return { id, kind, number, url: yield* urlOf(kept.secret) };
});

// The calling module supplies these amounts, so inconsistent totals indicate a bug.
const checkAmounts = ({ once, lines }: Asked) => {
  if ("back" in lines) return Effect.void;
  const wrong = lines.find(
    (line) =>
      !addsUp(line) ||
      line.quantity < 0 ||
      line.net < 0 ||
      line.discount < 0 ||
      line.taxes.some((tax) => tax.taxable < 0 || tax.amount < 0),
  );
  if (wrong)
    return Effect.die(new Error(`The amounts of "${wrong.title}" in ${once} don't add up.`));
  if (new Set(lines.map(({ source }) => source)).size < lines.length)
    return Effect.die(new Error(`Two lines of ${once} have the same source.`));
  return Effect.void;
};

export const findKnown = Effect.fnUntraced(function* ({
  once,
  source,
  sourceId,
  kind,
  currency,
}: Asked) {
  const { sql } = yield* Database;
  const [known] = yield* findNamed(sql`once = ${once}`);
  if (known) {
    const [same] = yield* sql`SELECT 1 FROM invoices_documents WHERE id = ${known.id}
      AND source = ${source} AND source_id = ${sourceId} AND kind = ${kind} AND currency = ${currency}`;
    if (!same)
      return yield* new Refusal({
        code: "condition",
        message: "This request belongs to another document.",
      });
  }
  return known;
});

// A refund can arrive while the invoice is still waiting for a number.
const hasInvoice = Effect.fnUntraced(function* ({ source, sourceId }: Asked) {
  const { sql } = yield* Database;
  const [one] = yield* sql`SELECT 1 FROM invoices_documents
      WHERE source = ${source} AND source_id = ${sourceId} AND kind = 'invoice'
    UNION ALL SELECT 1 FROM invoices_owed
      WHERE asked ->> 'source' = ${source} AND asked ->> 'sourceId' = ${sourceId}
        AND asked ->> 'kind' = 'invoice'`;
  return one !== undefined;
});

export const issue = Effect.fn("invoices.issue")(function* (asked: Asked) {
  const known = yield* findKnown(asked);
  if (known) return known;
  if (
    asked.kind === "invoice" &&
    ("back" in asked.lines || asked.lines.some((line) => line.invoice !== undefined))
  )
    return yield* new Refusal({ code: "invalid", message: "An invoice needs its own lines." });
  yield* checkAmounts(asked);
  // Sales before invoicing began have no invoice to credit.
  if (asked.kind === "credit_note" && !(yield* hasInvoice(asked))) return null;
  const ready = (yield* waitsForItsNumber) ? undefined : yield* findIssuerFor(asked);
  if (!ready) {
    yield* putOff(asked);
    return null;
  }
  return yield* write(asked, ready, yield* Clock.currentTimeMillis);
});

export const findIssuerFor = Effect.fnUntraced(function* (asked: Asked) {
  const all = yield* readIssuers;
  const { issuer: id, kind } = asked;
  if (kind === "credit_note") {
    const credit = yield* creditFor(asked);
    const issuer = [...all, ...(yield* readFormerIssuers)].find(
      (one) => one.id === credit.original.issuer.id,
    );
    return { issuer: issuer ?? credit.original.issuer, credit };
  }
  const original = yield* issuerAt(id, asked.suppliedAt);
  if (original) {
    // The sale keeps its seller. Its number comes from the series that goes on today.
    const current = all.find((one) => one.id === original.id);
    const numbers =
      current && Struct.pick(current, ["invoiceFormat", "creditFormat", "width", "yearStarts"]);
    return { issuer: { ...original, ...numbers } };
  }
  const issuer =
    all.find((one) => (id === null ? one.isMain : one.id === id)) ??
    (asked.sale ? (yield* readFormerIssuers).find((one) => one.id === id) : undefined);
  if (issuer) return { issuer };
  if (id !== null)
    return yield* new Refusal({ code: "not_found", message: `Nobody issues invoices as ${id}.` });
  return undefined;
});
