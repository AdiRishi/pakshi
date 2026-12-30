import type { InputOf } from "@repo/module/contract";
import { Call, Database, isOneOf, Jobs, staffRefusal, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as Struct from "effect/Struct";

import { Seller } from "../contract/document.ts";
import type { invoices, Issuer, IssuerForm, Kind } from "../contract/index.ts";
import { catchUpJob } from "../jobs.ts";
import { resumeRegistrations } from "../keeping/fiscal.ts";
import { readBack } from "../keeping/read-back.ts";
import { asksForNumbers, isConfirmed, mayHaveForgotten, nameBucket } from "../keeping/restores.ts";
import { asksBuyersFor, isKnown, rulesOf } from "../rules/countries.ts";
import { forStaff } from "../texts/staff/index.ts";
import { todayOf } from "../today.ts";
import { checkIssuer, checkNumbers, kinds } from "./check.ts";
import { closeIssuer, readFormerIssuers, readIssuers, writeIssuer } from "./rows.ts";
import { nextNumber, prefixFor } from "./series.ts";

type Input<Name extends keyof (typeof invoices)["operations"]> = InputOf<typeof invoices, Name>;

const Waiting = Schema.Struct({ waiting: Schema.Int });

const withNext = Effect.fnUntraced(function* (issuer: Effect.Success<typeof readIssuers>[number]) {
  const day = yield* todayOf(issuer);
  const next = {
    invoice: yield* nextNumber(issuer, "invoice", day),
    credit_note: yield* nextNumber(issuer, "credit_note", day),
  };
  return { ...issuer, next };
});

/** Who issues documents, each with the numbers that come next. */
export const readNext = Effect.flatMap(readIssuers, Effect.forEach(withNext));

/** After the site was put into another place, also for those who only issue credit notes. */
const readToConfirm = Effect.gen(function* () {
  if (!(yield* asksForNumbers)) return [];
  const former = yield* Effect.forEach(yield* readFormerIssuers, withNext);
  return [
    ...(yield* readNext),
    ...former.filter(({ next }) => next.invoice.hasBegun || next.credit_note.hasBegun),
  ];
});

export const listIssuers = Effect.gen(function* () {
  const { sql } = yield* Database;
  const count = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Waiting,
    execute: () => sql`SELECT count(*) AS waiting FROM invoices_owed`,
  });
  return {
    issuers: yield* readNext,
    waiting: (yield* Effect.orDie(count())).waiting,
    mayHaveForgotten: yield* mayHaveForgotten,
    toConfirm: (yield* readToConfirm).map(({ id, legalName, next }) => ({ id, legalName, next })),
  };
});

export const aboutCountry = Effect.fnUntraced(function* ({ country }: Input<"country">) {
  const { taxNumber, otherNumbers, legalForm, yearStarts, keepsFor, number } = rulesOf(country);
  const { payments, shop } = (yield* Call).release.definition;
  const formats = (yield* readIssuers).flatMap((one) => [one.invoiceFormat, one.creditFormat]);
  const unused = (letters: string) => {
    for (let count = 1; ; count += 1) {
      const format = `${letters}${count > 1 ? count : ""}-{year}-`;
      if (!formats.includes(format)) return format;
    }
  };
  return {
    taxNumber: {
      name: taxNumber.name,
      example: taxNumber.example,
      isNeeded: taxNumber.isNeeded === true && (payments?.tax ?? shop) !== undefined,
      neededForPayments: taxNumber.isNeeded === true && payments?.tax !== undefined,
    },
    otherNumbers: otherNumbers.map(({ name, example, isNeeded = false }) => ({
      name,
      example,
      isNeeded,
    })),
    legalForm: legalForm?.example ?? null,
    yearStarts,
    keepsFor,
    isKnown: isKnown(country),
    numberLength: number?.length ?? null,
    asksBuyersFor: payments?.tax ? asksBuyersFor(rulesOf(country)) : null,
    hasSeveralCurrencies: Object.keys(payments?.currencies ?? {}).length > 1,
    invoiceFormat: unused("INV"),
    creditFormat: unused("CN"),
  };
});

export const tidy = ({ collects, otherNumbers, ...form }: IssuerForm): IssuerForm => ({
  ...form,
  legalName: form.legalName.trim(),
  legalForm: form.legalForm.trim(),
  taxNumberName: form.taxNumberName.trim(),
  taxNumber: form.taxNumber.trim(),
  footer: form.footer.trim(),
  invoiceFormat: form.invoiceFormat.trim(),
  creditFormat: form.creditFormat.trim(),
  otherNumbers: otherNumbers
    .map(({ name, number }) => ({ name: name.trim(), number: number.trim() }))
    .filter(({ number }) => number !== ""),
  collects: collects.map((one) => ({ ...one, taxNumber: one.taxNumber?.trim() || null })),
});

const gone = staffRefusal("not_found", forStaff.said("issuer.gone"));

const findIssuer = Effect.fnUntraced(function* (id: string) {
  const all = yield* readIssuers;
  const issuer = all.find((one) => one.id === id);
  if (!issuer) return yield* gone;
  return { issuer, others: all.filter((one) => one.id !== id) };
});

/** Goes on with a higher number. Buyers have the ones below it, so there is no way back. */
const goOnAt = Effect.fnUntraced(function* (issuer: Issuer, kind: Kind, wanted: number | null) {
  const { sql } = yield* Database;
  const day = yield* todayOf(issuer);
  const now = yield* nextNumber(issuer, kind, day);
  const next = wanted ?? now.count;
  const prefix = prefixFor(issuer, kind, day);
  yield* checkNumbers(issuer, kind, prefix, next);
  if (next === now.count) return;
  if (next < 1) return yield* staffRefusal("out_of_range", forStaff.said("issuer.fromOne"));
  if (now.hasBegun && next < now.count)
    return yield* staffRefusal(
      "condition",
      forStaff.said("issuer.onlyHigher", { number: now.number }),
    );
  yield* sql`INSERT INTO invoices_series (issuer_id, kind, prefix, next)
    VALUES (${issuer.id}, ${kind}, ${prefix}, ${next})
    ON CONFLICT DO UPDATE SET next = excluded.next`;
});

const Issued = Schema.Struct({ id: Schema.String });

/**
 * The same business as it issued documents before, if staff write it down again: after they took it
 * away, or after the database went back to before it was there. So its numbers go on.
 */
const findFormer = Effect.fnUntraced(function* (
  { legalName, taxNumber }: IssuerForm,
  others: readonly Issuer[],
) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Issued,
    execute: () => sql`SELECT issuer_id AS id FROM invoices_documents
      WHERE content ->> '$.issuer.legalName' = ${legalName}
        AND content ->> '$.issuer.taxNumber' = ${taxNumber}
        AND NOT ${isOneOf(
          sql,
          "issuer_id",
          others.map(({ id }) => id),
        )}
      ORDER BY issued_at DESC LIMIT 1`,
  });
  return (yield* read())[0]?.id;
});

const save = Effect.fnUntraced(function* ({
  id,
  issuer: form,
  next,
  expected,
}: Input<"save_issuer">) {
  const found = id === null ? null : yield* findIssuer(id);
  const others = found ? found.others : yield* readIssuers;
  const isMain = form.isMain || others.length === 0;
  // Somebody has to stay the main one.
  if (!isMain && found?.issuer.isMain)
    return yield* staffRefusal("condition", forStaff.said("issuer.needsMain"), {
      fields: ["isMain"],
    });
  const written = tidy(form);
  const issuer: Issuer = {
    ...written,
    id: id ?? (yield* findFormer(written, others)) ?? crypto.randomUUID(),
    isMain,
  };
  if (expected) {
    const latest = found && (yield* withNext(found.issuer));
    if (
      !latest ||
      latest.revision !== expected.revision ||
      kinds.some((kind) => latest.next[kind].number !== expected.next[kind].number)
    )
      return yield* staffRefusal("condition", forStaff.said("issuer.changed"));
  }
  const checked = yield* checkIssuer(issuer, others);
  const previousMain = others.find((one) => one.isMain);
  if (isMain && previousMain) yield* writeIssuer({ ...previousMain, isMain: false });
  const revision = yield* writeIssuer(checked);
  yield* goOnAt(issuer, "invoice", next.invoice);
  yield* goOnAt(issuer, "credit_note", next.credit_note);
  yield* yield* (yield* Jobs).save(catchUpJob, {}, { key: "all" });
  return { id: issuer.id, revision };
}, transaction);

/**
 * Saves who issues documents. After the database went back, the copies in the bucket say first which
 * numbers buyers have already.
 */
export const saveIssuer = Effect.fn("invoices.saveIssuer")(function* (asked: Input<"save_issuer">) {
  yield* readBack.pipe(
    Effect.catchTag("BucketDown", () =>
      staffRefusal("condition", forStaff.said("issuer.readingBack")),
    ),
  );
  // So a backup from before the first sale knows its bucket too. The first copy tries it again.
  yield* Effect.catchTag(nameBucket, "BucketDown", () => Effect.void);
  return yield* save(asked);
});

/** Documents that wait are issued from the numbers that staff say. */
export const confirmNumbers = Effect.fnUntraced(function* (asked: Input<"confirm_numbers">) {
  const all = yield* readToConfirm;
  const ids = new Set(asked.issuers.map(({ id }) => id));
  if (
    !all.length ||
    ids.size !== asked.issuers.length ||
    ids.size !== all.length ||
    all.some(({ id }) => !ids.has(id))
  )
    return yield* staffRefusal("condition", forStaff.said("issuer.changed"));
  for (const { id, ...next } of asked.issuers) {
    const issuer = all.find((one) => one.id === id);
    if (!issuer) return yield* gone;
    for (const kind of kinds) yield* goOnAt(issuer, kind, next[kind]);
  }
  yield* isConfirmed;
  yield* resumeRegistrations;
  yield* yield* (yield* Jobs).save(catchUpJob, {}, { key: "all" });
});

export const removeIssuer = Effect.fnUntraced(function* ({ id }: Input<"remove_issuer">) {
  const { issuer, others } = yield* findIssuer(id);
  if (issuer.isMain && others.length)
    return yield* staffRefusal("condition", forStaff.said("issuer.needsMain"));
  yield* closeIssuer(id);
});

export const whereItCollects = Effect.fnUntraced(function* ({ issuer }: Input<"collects">) {
  const found = (yield* readIssuers).find(({ id, isMain }) =>
    issuer === null ? isMain : id === issuer,
  );
  if (!found) return null;
  const { id, timeZone, collects } = found;
  return { id, seller: Struct.pick(found, Struct.keys(Seller.fields)), timeZone, collects };
});

/** What the law asks of the buyers of the main issuer, and where that one is. */
export const needsPlace = Effect.gen(function* () {
  const main = (yield* readIssuers).find(({ isMain }) => isMain);
  if (!main) return null;
  const { country } = main.place;
  const asks = asksBuyersFor(rulesOf(country));
  return asks && { country, region: asks === "region", address: asks === "address" };
});
