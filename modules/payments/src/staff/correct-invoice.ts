import { readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { invoices } from "@repo/invoices/contract";
import type { InputOf } from "@repo/module/contract";
import { ask, rowsOf, staffReader, staffRefusal, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import type { money } from "../contract/staff.ts";
import { announce } from "../receipts/announce.ts";
import { correctionName } from "../receipts/documents.ts";
import { forStaff } from "../texts/staff/index.ts";
import { staffName } from "./lines.ts";
import { paymentOf } from "./payments.ts";

const nowhere = { line1: "", line2: "", city: "", region: "", postcode: "" };

/** The invoice that counts now, and the regions that its tax depends on. */
const findWrong = Effect.fnUntraced(function* ({ id }: Payment) {
  const all = yield* ask(invoices, "about", { source: "payments", sourceId: id });
  const last = all.findLast(({ kind }) => kind === "invoice");
  if (!last) return yield* staffRefusal("not_found", forStaff.said("invoice.none"));
  const { document } = yield* ask(invoices, "get", { id: last.id });
  const { country } = document.seller.place;
  const asked = yield* ask(invoices, "needs_place", {});
  const byRegion = asked?.region === true && asked.country === country;
  const regions = byRegion ? (placeForm(country, yield* staffReader)?.regions ?? []) : [];
  return {
    id: last.id,
    document,
    country,
    regions: regions.map(({ code, name }) => ({ code, name })),
  };
});

const readNote = rowsOf(Schema.Struct({ staff: Schema.String, once: Schema.String }));

/** Who issued this invoice in place of a wrong one, and with which click. */
const whoCorrected = Effect.fnUntraced(function* (payment: string, number: string) {
  const { sql } = yield* Books;
  const [found] = yield* readNote(sql`SELECT note ->> 'staff' AS staff, note ->> 'once' AS once
    FROM payments_story WHERE payment_id = ${payment}
      AND note ->> '_tag' = 'invoice_corrected' AND note ->> 'number' = ${number}`);
  return found ?? null;
});

export const prepareCorrection = Effect.fnUntraced(function* ({
  payment,
}: InputOf<typeof money, "prepare_correction">) {
  const { document, country, regions } = yield* findWrong(yield* paymentOf(payment));
  const { name, place } = document.buyer;
  return {
    number: document.number,
    name,
    place: place ?? { ...nowhere, country },
    country,
    regions,
  };
});

export const correctInvoice = Effect.fnUntraced(function* ({
  payment: id,
  number: seen,
  name: typedName,
  place: typed,
  withheld,
  reason,
  once,
}: InputOf<typeof money, "correct_invoice">) {
  const { sql, payments, subscriptions, note } = yield* Books;
  const payment = yield* paymentOf(id);
  const { id: latest, document, country, regions } = yield* findWrong(payment);
  if (document.number !== seen) {
    const by = yield* whoCorrected(id, document.number);
    const isTheirs = by === null || by.once === once;
    return { id: latest, number: document.number, colleague: isTheirs ? null : by.staff };
  }
  const wrong = (field: string) =>
    staffRefusal("invalid", forStaff.said("invoice.place"), { fields: [field] });
  const name = typedName.trim();
  if (!name)
    return yield* staffRefusal("invalid", forStaff.said("record.no_name"), { fields: ["name"] });
  const form = placeForm(typed.country, yield* staffReader);
  if (!form) return yield* wrong("place");
  const { place: read, mistakes } = readPlace(form, typed);
  const asksRegion = typed.country === country && regions.length > 0;
  if (asksRegion && !regions.some(({ code }) => code === read.region)) return yield* wrong("place");
  // Nobody has to know the region of a country abroad.
  const { region: _, ...others } = mistakes;
  if (!withheld && Object.keys(others).length) return yield* wrong("place");
  const place = withheld
    ? { ...nowhere, country: typed.country, region: asksRegion ? read.region : "" }
    : read;
  if (name === document.buyer.name && Equal.equals(place, document.buyer.place))
    return yield* staffRefusal("invalid", forStaff.said("invoice.same"));

  const buyer = { buyerName: name, buyerPlace: place };
  yield* payments.update(id, buyer);
  // The invoices of the next months are right then too.
  yield* subscriptions.updateAll(sql`id = ${payment.subscriptionId}`, buyer);
  const { invoice } = yield* ask(invoices, "correct", {
    once: correctionName(once),
    number: seen,
    reason,
    source: "payments",
    sourceId: id,
    buyer: { name, place, taxNumber: null },
  });
  const about = { payment: id };
  yield* note(about, {
    _tag: "invoice_corrected",
    staff: yield* staffName,
    reason,
    number: invoice.number,
    once,
  });
  yield* announce("invoice_corrected", [once], about, { correction: once });
  return { id: invoice.id, number: invoice.number, colleague: null };
}, transaction);
