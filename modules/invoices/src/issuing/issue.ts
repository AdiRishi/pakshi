import { dayOf, newSecret } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import { Database, Jobs, Refusal, tell } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { type Document, type DocumentLine, invoices, type Issuer } from "../contract/index.ts";
import { issuerAt, readFormerIssuers, readIssuers } from "../issuers/rows.ts";
import { takeNumber } from "../issuers/series.ts";
import { keepJob } from "../jobs.ts";
import { findStored } from "../keeping/keep.ts";
import { writeDocument } from "../page/write.ts";
import { findNamed, urlOf } from "../reading/named.ts";
import { rulesOf } from "../rules/countries.ts";
import { addsUp, totalsOf } from "../rules/documents.ts";
import { inRegion } from "../rules/regions.ts";
import { linesGoingBack } from "./going-back.ts";
import { type Kept, saveKept } from "./kept.ts";
import { putOff, waitsForItsNumber } from "./owed.ts";
import { isReplaced } from "./replaced.ts";

export type Asked = InputOf<typeof invoices, "issue">;

const Billed = Schema.Struct({ source: Schema.String, net: Schema.Int, gross: Schema.Int });
const Corrected = Schema.Struct({ number: Schema.String, issuedOn: Schema.String });

/**
 * What the documents about a thing say of its lines up to now, and which invoices those are. One that
 * another invoice has replaced isn't among them.
 */
const readBilled = Effect.fnUntraced(function* (
  { source, sourceId }: Asked,
  lines: readonly DocumentLine[],
) {
  const { sql } = yield* Database;
  const named = sql`d.source = ${source} AND d.source_id = ${sourceId}
    AND ${sql.in(
      "l.source",
      lines.map((line) => line.source),
    )}`;
  const from = sql`FROM invoices_documents d JOIN invoices_lines l ON l.document_id = d.id`;
  const billed = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Billed,
    execute: () => sql`SELECT l.source,
        sum(CASE d.kind WHEN 'invoice' THEN l.net ELSE -l.net END) AS net,
        sum(CASE d.kind WHEN 'invoice' THEN l.gross ELSE -l.gross END) AS gross
      ${from} WHERE ${named} GROUP BY l.source`,
  });
  const corrected = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Corrected,
    execute: () => sql`SELECT DISTINCT d.number, d.issued_on AS issuedOn ${from}
      WHERE ${named} AND d.kind = 'invoice' AND NOT ${isReplaced(sql)}
      ORDER BY d.issued_at, d.count`,
  });
  return {
    left: new Map((yield* billed()).map((one) => [one.source, one])),
    corrects: yield* corrected(),
  };
});

/** Nobody gets more back than an invoice says. */
const findCorrected = Effect.fnUntraced(function* (asked: Asked, lines: readonly DocumentLine[]) {
  const { left, corrects } = yield* readBilled(asked, lines);
  const over = lines.find(({ source, net, gross }) => {
    const billed = left.get(source);
    return !billed || net > billed.net || gross > billed.gross;
  });
  if (over)
    return yield* new Refusal({
      code: "condition",
      message: `The credit note takes back more of "${over.title}" than its invoices have.`,
    });
  return corrects;
});

/** The business can have another number where the tax is due. */
const taxNumberAt = ({ collects, taxNumber }: Issuer, { country, region }: Document["place"]) =>
  [`${country}-${region}`, country]
    .map((place) => collects.find((one) => one.place === place))
    .find((one) => one !== undefined)?.taxNumber ?? taxNumber;

const yearsLater = (day: string, years: number) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return dayOf(date.getTime(), "UTC");
};

const lastInvoice = Effect.fnUntraced(function* ({ source, sourceId }: Asked) {
  const { sql } = yield* Database;
  const [last] = yield* findStored(sql`id = (SELECT id FROM invoices_documents
    WHERE source = ${source} AND source_id = ${sourceId} AND kind = 'invoice'
    ORDER BY issued_at DESC, rowid DESC LIMIT 1)`);
  return last?.content;
});

/** Where the tax is due if nobody says it: with the buyer if the law looks at that, and else with the seller. */
const usualPlace = ({ buyer }: Asked, issuer: Issuer) => {
  const { country, region } =
    (rulesOf(issuer.place.country).byRegion && buyer.place) || issuer.place;
  return { country, region };
};

/** Who sells and where the tax is due. A credit note says it as the invoice that it corrects. */
const partiesOf = Effect.fnUntraced(function* (asked: Asked, issuer: Issuer) {
  const last = asked.kind === "credit_note" ? yield* lastInvoice(asked) : undefined;
  if (last) return { seller: last.document.seller, place: last.document.place };
  const place = asked.place ?? usualPlace(asked, issuer);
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
});

/**
 * Issues a document now. It is a part of the transaction of whoever asks. `others` are the documents
 * that it names, if they don't follow from its lines.
 */
export const write = Effect.fnUntraced(function* (
  asked: Asked,
  issuer: Issuer,
  others: Partial<Pick<Document, "corrects" | "replacedBy">> = {},
) {
  const { kind, currency, language, buyer, suppliedAt, once, source, sourceId } = asked;
  const issuedAt = yield* Clock.currentTimeMillis;
  const issuedOn = dayOf(issuedAt, issuer.timeZone);
  const { seller, place } = yield* partiesOf(asked, issuer);
  const lines =
    "back" in asked.lines
      ? yield* linesGoingBack(asked, asked.lines.back)
      : asked.lines.map((line) => inRegion(line, seller.place, place));
  const corrects = kind === "credit_note" ? yield* findCorrected(asked, lines) : [];
  const { prefix, count, number } = yield* takeNumber(issuer, kind, issuedOn);
  const document: Document = {
    kind,
    number,
    issuedOn,
    suppliedOn: dayOf(suppliedAt, issuer.timeZone),
    currency,
    language,
    seller,
    buyer,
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
    issuerId: issuer.id,
    prefix,
    count,
    issuedAt,
    keepUntil: yearsLater(issuedOn, issuer.keepsFor),
    document,
    written: writeDocument(document),
  };
  const { id } = kept;
  const nothing = { registration: null, copy_bytes: null, pdf_bytes: null };
  yield* saveKept(kept, { is_late: 0, registering: 0, ...nothing });
  const answers = yield* tell(invoices, "issued", {
    id,
    once,
    issuer: issuer.id,
    source,
    sourceId,
    document,
  });
  const { sql } = yield* Database;
  if (answers.some(({ registers }) => registers))
    yield* sql`UPDATE invoices_documents SET registering = 1 WHERE id = ${id}`;
  if (answers.some(({ sends }) => sends))
    yield* sql`UPDATE invoices_documents SET is_late = 1 WHERE id = ${id}`;
  yield* yield* (yield* Jobs).save(keepJob, { id, number }, { key: id });
  return { id, kind, number, url: yield* urlOf(kept.secret) };
});

/** A mistake of the module that asks, and nobody else can cause it. */
const checkAmounts = ({ once, lines }: Asked) => {
  if ("back" in lines) return Effect.void;
  const wrong = lines.find((line) => !addsUp(line));
  if (wrong)
    return Effect.die(new Error(`The amounts of "${wrong.title}" in ${once} don't add up.`));
  if (new Set(lines.map(({ source }) => source)).size < lines.length)
    return Effect.die(new Error(`Two lines of ${once} have the same source.`));
  return Effect.void;
};

/** The document that was issued under this name already. */
export const findKnown = Effect.fnUntraced(function* ({ once }: Asked) {
  const { sql } = yield* Database;
  const [known] = yield* findNamed(sql`once = ${once}`);
  return known;
});

/** Whether something has an invoice, or gets one as soon as it can have its number. */
const hasInvoice = Effect.fnUntraced(function* ({ source, sourceId }: Asked) {
  const { sql } = yield* Database;
  const [one] = yield* sql`SELECT 1 FROM invoices_documents
      WHERE source = ${source} AND source_id = ${sourceId} AND kind = 'invoice'
    UNION ALL SELECT 1 FROM invoices_owed
      WHERE asked ->> 'source' = ${source} AND asked ->> 'sourceId' = ${sourceId}
        AND asked ->> 'kind' = 'invoice'`;
  return one !== undefined;
});

export const issue = Effect.fnUntraced(function* (asked: Asked) {
  const known = yield* findKnown(asked);
  if (known) return known;
  yield* checkAmounts(asked);
  // It was sold before the business had to give invoices, so nothing says that amount.
  if (asked.kind === "credit_note" && !(yield* hasInvoice(asked))) return null;
  const issuer = yield* findIssuerFor(asked);
  if (!issuer || (yield* waitsForItsNumber)) {
    yield* putOff(asked);
    return null;
  }
  return yield* write(asked, issuer);
});

/** `undefined` until staff have said who issues. */
export const findIssuerFor = Effect.fnUntraced(function* (asked: Asked) {
  const all = yield* readIssuers;
  const { issuer: id, kind } = asked;
  const last = kind === "credit_note" ? yield* lastInvoice(asked) : undefined;
  if (last)
    // Its numbers go on, also after staff took the business away.
    return [...all, ...(yield* readFormerIssuers)].find((one) => one.id === last.issuerId);
  const original = yield* issuerAt(id, asked.suppliedAt);
  if (original) return original;
  if (id === null) return all.find(({ isMain }) => isMain);
  return (
    all.find((one) => one.id === id) ??
    (yield* new Refusal({
      code: "not_found",
      message: `Nobody issues invoices as ${id}.`,
    }))
  );
});
