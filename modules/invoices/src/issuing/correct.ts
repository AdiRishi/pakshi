import { dayOf } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import { Database, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { DocumentLine, invoices } from "../contract/index.ts";
import { readFormerIssuers, readIssuers } from "../issuers/rows.ts";
import { nextNumber } from "../issuers/series.ts";
import { findStored } from "../keeping/keep.ts";
import { findNamed } from "../reading/named.ts";
import { asOneTax } from "../rules/regions.ts";
import { forStaff } from "../texts/staff/index.ts";
import { linesLeft } from "./going-back.ts";
import { write } from "./issue.ts";
import { waitsForItsNumber } from "./owed.ts";

/** What is left of a line, as an invoice says it: the whole thing, for less. */
const asSold = (left: DocumentLine, sold: DocumentLine | undefined): DocumentLine =>
  sold
    ? { ...left, quantity: sold.quantity, discount: sold.unitNet * sold.quantity - left.net }
    : left;

/**
 * Takes back what is left of the last invoice about a thing, and issues a new one for it. No money
 * moves, and each of the two names the other.
 */
export const correct = Effect.fnUntraced(function* ({
  once,
  source,
  sourceId,
  buyer,
}: InputOf<typeof invoices, "correct">) {
  const { sql } = yield* Database;
  const names = { credit_note: `${once}:credit_note`, invoice: `${once}:invoice` };
  const [credit_note] = yield* findNamed(sql`once = ${names.credit_note}`);
  const [invoice] = yield* findNamed(sql`once = ${names.invoice}`);
  if (credit_note && invoice) return { credit_note, invoice };

  const documents = yield* findStored(sql`source = ${source} AND source_id = ${sourceId}`);
  const wrong = documents.findLast(({ content }) => content.document.kind === "invoice")?.content;
  if (!wrong) return yield* staffRefusal("not_found", forStaff.said("correct.none"));
  if (yield* waitsForItsNumber)
    return yield* staffRefusal("condition", forStaff.said("correct.later"));
  const left = linesLeft(documents);
  const back = left.reduce((sum, { gross }) => sum + gross, 0);
  if (back === 0) return yield* staffRefusal("condition", forStaff.said("correct.wentBack"));
  const all = [...(yield* readIssuers), ...(yield* readFormerIssuers)];
  const issuer = all.find(({ id }) => id === wrong.issuerId);
  if (!issuer) return yield* staffRefusal("condition", forStaff.said("issuer.gone"));

  const now = yield* Clock.currentTimeMillis;
  const { document } = wrong;
  const { currency, language, number, issuedOn, suppliedOn, seller } = document;
  const about = {
    source,
    sourceId,
    ...(wrong.sourceAttempt !== undefined && { sourceAttempt: wrong.sourceAttempt }),
    issuer: issuer.id,
    currency,
    language,
    place: null,
  };
  const next = yield* nextNumber(issuer, "invoice", dayOf(now, issuer.timeZone));
  const taken = yield* write(
    {
      ...about,
      once: names.credit_note,
      kind: "credit_note",
      buyer: document.buyer,
      suppliedAt: now,
      lines: { back },
    },
    issuer,
    { replacedBy: next.number },
  );
  const [first, ...others] = left.map((line) =>
    asOneTax(
      asSold(
        line,
        document.lines.find((sold) => sold.source === line.source),
      ),
      seller.place.country,
    ),
  );
  if (!first) return yield* Effect.die(new Error(`Nothing is left of ${number}.`));
  const suppliedAt = Temporal.PlainDate.from(suppliedOn).toZonedDateTime({
    timeZone: issuer.timeZone,
    plainTime: "12:00",
  });
  const issued = yield* write(
    {
      ...about,
      once: names.invoice,
      kind: "invoice",
      buyer,
      suppliedAt: suppliedAt.epochMilliseconds,
      lines: [first, ...others],
    },
    issuer,
    {
      corrects: [
        { number, issuedOn },
        { number: taken.number, issuedOn: dayOf(now, issuer.timeZone) },
      ],
    },
  );
  return { credit_note: taken, invoice: issued };
}, transaction);
