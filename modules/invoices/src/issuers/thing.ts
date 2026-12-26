import { addressLines } from "@repo/addresses/world";
import type { Database, LoggedValue, ReadThing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { forStaff } from "../texts/staff/index.ts";
import { readNext } from "./operations.ts";

const idIn = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));

type Label = Extract<Parameters<typeof forStaff.said>[0], `log.${string}`>;

/** Who issues invoices, for the activity log. A new one has its ID only in the answer. */
export const issuerThing: ReadThing<Database> = Effect.fnUntraced(function* (input, done) {
  const { id } = Option.getOrElse(
    Option.orElse(idIn(input), () => idIn(done)),
    () => ({ id: "" }),
  );
  const issuer = (yield* readNext).find((one) => one.id === id);
  if (!issuer) return null;
  const values: readonly (readonly [Exclude<Label, "log.documents">, LoggedValue])[] = [
    ["log.legalName", issuer.legalName],
    ["log.legalForm", issuer.legalForm],
    ["log.timeZone", issuer.timeZone],
    ["log.place", addressLines(issuer.place, "en").join(", ")],
    ["log.taxNumberName", issuer.taxNumberName],
    ["log.taxNumber", issuer.taxNumber],
    ["log.otherNumbers", issuer.otherNumbers.map((one) => `${one.name} ${one.number}`).join(", ")],
    ["log.footer", issuer.footer],
    ["log.yearStarts", issuer.yearStarts],
    ["log.invoiceFormat", issuer.invoiceFormat],
    ["log.creditFormat", issuer.creditFormat],
    ["log.nextInvoice", issuer.next.invoice.number],
    ["log.nextCredit", issuer.next.credit_note.number],
    ["log.keepsFor", issuer.keepsFor],
    ["log.isMain", issuer.isMain],
    ["log.collects", issuer.collects.map(({ place }) => place).join(", ")],
  ];
  return {
    kind: "issuer",
    id,
    name: issuer.legalName,
    needs: "settings.edit",
    fields: Object.fromEntries(
      values.map(([label, value]) => [label, { label: forStaff.said(label), value }]),
    ),
  };
});
