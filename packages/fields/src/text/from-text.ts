import type { FieldDefinition } from "@repo/definition";
import { momentOf } from "@repo/definition/time";
import { decimalsOf, readDecimal } from "@repo/definition/values";
import { wireDate, wireMoney, type Json } from "@repo/definition/wire";

type Typed = Extract<FieldDefinition, { readonly kind: "number" | "money" | "datetime" }>;

/** One with too many decimals, which goes on so that the visitor hears how many there can be. */
const tooExact = /^-?\d+\.\d*[1-9]$/u;

/**
 * Turns what a visitor typed into a value of the wire. What can't be read goes on as it is, so that the
 * check of the field says what is wrong with it.
 */
export function fromText(field: Typed, typed: string, timeZone: string): Json {
  const text = typed.trim();
  if (!text) return null;
  switch (field.kind) {
    case "number":
      return (
        readDecimal(text, field.decimals ?? 0)?.value ?? (tooExact.test(text) ? Number(text) : text)
      );
    case "money": {
      const amount = readDecimal(text, decimalsOf(field.currency));
      return amount ? wireMoney(amount.units, field.currency) : text;
    }
    // A clock's time where the business is, such as "2027-03-01T09:00".
    case "datetime": {
      const moment = momentOf(text, timeZone);
      return moment === undefined ? text : wireDate(new Date(moment));
    }
  }
}
