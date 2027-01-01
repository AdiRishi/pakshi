import { type FieldDefinition, readTyped } from "@repo/definition";
import type { Source } from "@repo/definition/numbers";
import { momentOf } from "@repo/definition/time";
import { wireDate, type Json } from "@repo/definition/wire";

type Typed = Extract<FieldDefinition, { readonly kind: "number" | "money" | "datetime" }>;

/**
 * Turns what a visitor typed into a value of the wire. What can't be read goes on as it is, so that the
 * check of the field says what is wrong with it.
 */
export function fromText(
  field: Typed,
  typed: string,
  { timeZone, ...source }: Source & { readonly timeZone: string },
): Json {
  if (field.kind !== "datetime") return readTyped(field, typed, source);
  const text = typed.trim();
  if (!text) return null;
  // A clock's time where the business is, such as "2027-03-01T09:00".
  const moment = momentOf(text, timeZone);
  return moment === undefined ? text : wireDate(new Date(moment));
}
