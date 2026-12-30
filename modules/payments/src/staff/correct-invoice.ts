import { readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { invoices } from "@repo/invoices/contract";
import { readBusinessBuyer } from "@repo/invoices/rules";
import type { InputOf } from "@repo/module/contract";
import {
  ask,
  hash,
  Refusal,
  rowsOf,
  staffReader,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import type { money } from "../contract/staff.ts";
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
  const { buyer } = document;
  return {
    number: document.number,
    buyer:
      buyer.kind === "business"
        ? buyer
        : {
            ...buyer,
            place: buyer.place ?? { ...nowhere, country },
            withheld: !buyer.place?.line1,
          },
    country,
    regions,
  };
});

const readCorrection = Effect.fnUntraced(function* (
  buyer: InputOf<typeof money, "correct_invoice">["buyer"],
  { document, country, regions }: Effect.Success<ReturnType<typeof findWrong>>,
) {
  if (buyer.kind === "business") {
    const billing = readBusinessBuyer(buyer);
    if (typeof billing === "string")
      return yield* new Refusal({ code: "invalid", message: billing, fields: ["buyer"] });
    return billing;
  }
  if (document.buyer.kind === "business")
    return yield* staffRefusal("invalid", forStaff.said("invoice.business"));

  const { name: typedName, place: typed, withheld } = buyer;
  const wrongPlace = () =>
    staffRefusal("invalid", forStaff.said("invoice.place"), { fields: ["place"] });
  const name = typedName.trim();
  if (!name)
    return yield* staffRefusal("invalid", forStaff.said("record.no_name"), { fields: ["name"] });
  const form = placeForm(typed.country, yield* staffReader);
  if (!form) return yield* wrongPlace();
  const { place: read, mistakes } = readPlace(form, typed);
  const asksRegion = typed.country === country && regions.length > 0;
  if (asksRegion && !regions.some(({ code }) => code === read.region)) return yield* wrongPlace();
  // Nobody has to know the region of a country abroad.
  const { region: _, ...others } = mistakes;
  if (!withheld && Object.keys(others).length) return yield* wrongPlace();
  const place = withheld
    ? { ...nowhere, country: typed.country, region: asksRegion ? read.region : "" }
    : read;
  return { kind: buyer.kind, name, place };
});

export const correctInvoice = Effect.fnUntraced(function* ({
  payment: id,
  number: seen,
  buyer: typed,
  reason,
  once,
}: InputOf<typeof money, "correct_invoice">) {
  const { payments, subscriptions, note } = yield* Books;
  const payment = yield* paymentOf(id);
  const current = yield* findWrong(payment);
  const { document } = current;
  // Invoices and correction emails share one name across all payments.
  const correction = yield* hash(id, seen, once);
  if (document.number !== seen) {
    const by = yield* whoCorrected(id, document.number);
    const isTheirs = by === null || by.once === correction;
    return { id: current.id, number: document.number, colleague: isTheirs ? null : by.staff };
  }
  const buyer = yield* readCorrection(typed, current);
  if (Equal.equals(buyer, document.buyer))
    return yield* staffRefusal("invalid", forStaff.said("invoice.same"));

  const changes =
    buyer.kind === "business"
      ? { billing: buyer }
      : { buyerName: buyer.name, buyerPlace: buyer.place };
  yield* payments.update(id, changes);
  if (payment.subscriptionId !== null) yield* subscriptions.update(payment.subscriptionId, changes);
  const { invoice } = yield* ask(invoices, "correct", {
    once: correctionName(correction),
    number: seen,
    reason,
    source: "payments",
    sourceId: id,
    buyer,
    billingOnly: buyer.kind === "business",
  });
  const about = { payment: id };
  yield* note(about, {
    _tag: "invoice_corrected",
    staff: yield* staffName,
    reason,
    number: invoice.number,
    once: correction,
  });
  return { id: invoice.id, number: invoice.number, colleague: null };
}, transaction);
