import { sumOf } from "@repo/definition/numbers/server";
import { dayOf } from "@repo/definition/time";
import type { InputOf } from "@repo/module/contract";
import { Database, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { invoices } from "../contract/index.ts";
import { readFormerIssuers, readIssuers } from "../issuers/rows.ts";
import { nextNumber } from "../issuers/series.ts";
import { findStored } from "../keeping/keep.ts";
import { findNamed } from "../reading/named.ts";
import { rulesOf } from "../rules/countries.ts";
import { asOneTax } from "../rules/regions.ts";
import { forStaff } from "../texts/staff/index.ts";
import { creditHeader, creditLine, linesLeft } from "./going-back.ts";
import { type Asked, write } from "./issue.ts";
import { waitsForItsNumber } from "./owed.ts";

/**
 * Takes back what is left of the selected invoice, and issues a new one for it. No money
 * moves, and each of the two names the other.
 */
export const correct = Effect.fn("invoices.correct")(function* ({
  once,
  source,
  sourceId,
  buyer,
  billingOnly,
  number,
  reason,
}: InputOf<typeof invoices, "correct">) {
  const { sql } = yield* Database;
  const names = { credit_note: `${once}:credit_note`, invoice: `${once}:invoice` };
  const [credit_note] = yield* findNamed(sql`once = ${names.credit_note}`);
  const [invoice] = yield* findNamed(sql`once = ${names.invoice}`);
  if (credit_note && invoice) return { credit_note, invoice };

  const documents = yield* findStored(sql`source = ${source} AND source_id = ${sourceId}`);
  const original = documents.find(
    ({ content }) => content.document.kind === "invoice" && content.document.number === number,
  );
  if (!original) return yield* staffRefusal("not_found", forStaff.said("correct.none"));
  if (original.fiscal?.status === "pending" || original.fiscal?.status === "unknown")
    return yield* staffRefusal("condition", forStaff.said("correct.awaiting"));
  const wrong = original.content;
  if (yield* waitsForItsNumber)
    return yield* staffRefusal("condition", forStaff.said("correct.later"));
  const left = linesLeft(wrong, documents);
  const back = sumOf(left.map(({ gross }) => gross));
  if (back === 0) return yield* staffRefusal("condition", forStaff.said("correct.wentBack"));
  const all = [...(yield* readIssuers), ...(yield* readFormerIssuers)];
  const issuer = all.find(({ id }) => id === wrong.issuer.id) ?? wrong.issuer;

  const now = yield* Clock.currentTimeMillis;
  const { document } = wrong;
  const { currency, language, issuedOn, suppliedOn, seller } = document;
  const about = {
    source,
    sourceId,
    reason,
    ...(wrong.sourceAttempt !== undefined && { sourceAttempt: wrong.sourceAttempt }),
    issuer: issuer.id,
    currency,
    language,
    place: null,
  };
  const next = yield* nextNumber(issuer, "invoice", dayOf(now, issuer.timeZone));
  const credit: Asked = {
    ...about,
    once: names.credit_note,
    kind: "credit_note",
    buyer: document.buyer,
    suppliedAt: now,
    lines: { back, invoice: number },
  };
  const taken = yield* write(
    credit,
    {
      issuer,
      credit: {
        ...creditHeader(wrong),
        lines: left.map((line) => creditLine(line, document)),
      },
    },
    now,
    { replacedBy: next.number, suppliedOn },
  );
  const { country, region } =
    (!billingOnly &&
      buyer.kind === "individual" &&
      rulesOf(seller.place.country).byRegion &&
      buyer.place) ||
    document.place;
  const destination = { country, region };
  const moved =
    destination.country !== document.place.country || destination.region !== document.place.region;
  const [first, ...others] = moved
    ? left.map((line) => asOneTax(line, seller.place.country))
    : left;
  if (!first) return yield* staffRefusal("condition", forStaff.said("correct.wentBack"));
  const issued = yield* write(
    {
      ...about,
      once: names.invoice,
      kind: "invoice",
      buyer,
      ...(document.calculation &&
        document.taxOn && {
          sale: {
            calculation: document.calculation,
            taxOn: document.taxOn,
            payment: document.payment ?? null,
            registration: document.registration ?? null,
            seller,
          },
        }),
      place: destination,
      suppliedAt: now,
      lines: [first, ...others],
    },
    { issuer },
    now,
    {
      seller,
      suppliedOn,
      corrects: [
        { number, issuedOn },
        { number: taken.number, issuedOn: dayOf(now, issuer.timeZone) },
      ],
    },
  );
  return { credit_note: taken, invoice: issued };
}, transaction);
