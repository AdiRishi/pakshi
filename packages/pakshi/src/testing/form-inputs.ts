import { decimalsOf } from "@repo/definition/values";
import { formInputs } from "@repo/definition/wire";
import type { Money, Value, ValueObject } from "@repo/module/site";

/** Writes values into the inputs of a form, as a visitor does in a browser, and waits long enough. */
export function fillInForm(values: ValueObject, timeZone: string) {
  const form = new FormData();
  form.set(formInputs.trap, "");
  form.set(formInputs.waited, "60000");
  for (const [name, value] of Object.entries(values))
    for (const one of Array.isArray(value) ? value : [value]) {
      const written = writeInput(one, timeZone);
      if (written !== null) form.append(name, written);
    }
  return form;
}

function writeInput(value: Value, timeZone: string): string | File | null {
  if (value === undefined || value === null) return null;
  if (value instanceof File) return value;
  if (value instanceof Date)
    return Temporal.Instant.fromEpochMilliseconds(value.getTime())
      .toZonedDateTimeISO(timeZone)
      .toPlainDateTime()
      .toString({ smallestUnit: "minute" });
  if (!(value instanceof Object)) return String(value);
  // SAFETY: A form has no lists, so this is an amount.
  const { minorUnits, currency } = value as Money;
  const decimals = decimalsOf(currency);
  return (minorUnits / 10 ** decimals).toFixed(decimals);
}
