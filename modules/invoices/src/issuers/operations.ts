import type { InputOf } from "@repo/module/contract";
import { Database, Jobs, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { invoices, Issuer, IssuerForm, Kind } from "../contract/index.ts";
import { catchUpJob } from "../jobs.ts";
import { isKnown, rulesOf } from "../rules/countries.ts";
import { forStaff } from "../texts/staff/index.ts";
import { today } from "../today.ts";
import { checkIssuer } from "./check.ts";
import { readIssuers, writeIssuer } from "./rows.ts";
import { nextNumber, prefixFor } from "./series.ts";

type Input<Name extends keyof (typeof invoices)["operations"]> = InputOf<typeof invoices, Name>;

const Waiting = Schema.Struct({ waiting: Schema.Int });

export const readNext = Effect.gen(function* () {
  const day = yield* today;
  return yield* Effect.forEach(yield* readIssuers, (issuer) =>
    Effect.all({
      invoice: nextNumber(issuer, "invoice", day),
      credit_note: nextNumber(issuer, "credit_note", day),
    }).pipe(Effect.map((next) => ({ ...issuer, next }))),
  );
});

export const listIssuers = Effect.gen(function* () {
  const { sql } = yield* Database;
  const count = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Waiting,
    execute: () => sql`SELECT count(*) AS waiting FROM invoices_owed`,
  });
  return { issuers: yield* readNext, waiting: (yield* Effect.orDie(count())).waiting };
});

export const aboutCountry = Effect.fnUntraced(function* ({ country }: Input<"country">) {
  const { taxNumber, otherNumbers, yearStarts, keepsFor, number } = rulesOf(country);
  const formats = (yield* readIssuers).flatMap((one) => [one.invoiceFormat, one.creditFormat]);
  const unused = (letters: string) => {
    for (let count = 1; ; count += 1) {
      const format = `${letters}${count > 1 ? count : ""}-{year}-`;
      if (!formats.includes(format)) return format;
    }
  };
  return {
    taxNumber: { name: taxNumber.name, example: taxNumber.example },
    otherNumbers,
    yearStarts,
    keepsFor,
    isKnown: isKnown(country),
    numberLength: number?.length ?? null,
    invoiceFormat: unused("INV"),
    creditFormat: unused("CN"),
  };
});

export const tidy = ({ collects, otherNumbers, ...form }: IssuerForm): IssuerForm => ({
  ...form,
  legalName: form.legalName.trim(),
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

/** Goes on with the numbers of another program, before Pakshi has issued one of them. */
const beginAt = Effect.fnUntraced(function* (issuer: Issuer, kind: Kind, next: number | null) {
  if (next === null) return;
  const { sql } = yield* Database;
  const day = yield* today;
  const now = yield* nextNumber(issuer, kind, day);
  if (next === now.count) return;
  if (now.hasBegun) return yield* staffRefusal("condition", forStaff.said("issuer.hasBegun"));
  if (next < 1) return yield* staffRefusal("out_of_range", forStaff.said("issuer.fromOne"));
  yield* sql`INSERT INTO invoices_series (issuer_id, kind, prefix, next)
    VALUES (${issuer.id}, ${kind}, ${prefixFor(issuer, kind, day)}, ${next})
    ON CONFLICT DO UPDATE SET next = excluded.next`;
});

export const saveIssuer = Effect.fnUntraced(function* ({
  id,
  issuer: form,
  next,
}: Input<"save_issuer">) {
  const found = id === null ? null : yield* findIssuer(id);
  const others = found ? found.others : yield* readIssuers;
  const isMain = form.isMain || others.length === 0;
  // Somebody has to stay the main one.
  if (!isMain && found?.issuer.isMain)
    return yield* staffRefusal("condition", forStaff.said("issuer.needsMain"), {
      fields: ["isMain"],
    });
  const issuer: Issuer = { ...tidy(form), id: id ?? crypto.randomUUID(), isMain };
  yield* checkIssuer(issuer, others);
  yield* writeIssuer(issuer);
  yield* beginAt(issuer, "invoice", next.invoice);
  yield* beginAt(issuer, "credit_note", next.credit_note);
  yield* yield* (yield* Jobs).save(catchUpJob, {}, { key: "all" });
  return { id: issuer.id };
});

export const removeIssuer = Effect.fnUntraced(function* ({ id }: Input<"remove_issuer">) {
  const { issuer, others } = yield* findIssuer(id);
  if (issuer.isMain && others.length)
    return yield* staffRefusal("condition", forStaff.said("issuer.needsMain"));
  yield* (yield* Database).sql`DELETE FROM invoices_issuers WHERE id = ${id}`;
});
