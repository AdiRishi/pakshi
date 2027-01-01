import { editableAmount } from "@repo/definition/numbers";
import { clockTimeOf } from "@repo/definition/time";
import { formInputs } from "@repo/definition/wire";
import type { Money, Value, ValueObject } from "@repo/module/site";

/** Writes values into the inputs of a form, as a visitor does in a browser, and waits long enough. */
export function fillInForm(
  values: ValueObject,
  page: { readonly timeZone: string; readonly locale: string },
) {
  const form = new FormData();
  form.set(formInputs.trap, "");
  form.set(formInputs.waited, "60000");
  const fill = (some: ValueObject, prefix = "") => {
    for (const [name, value] of Object.entries(some))
      if (hasParts(value)) fill(value, `${prefix}${name}.`);
      else
        for (const one of Array.isArray(value) ? value : [value]) {
          const written = writeInput(one, page);
          if (written !== null) form.append(prefix + name, written);
        }
  };
  fill(values);
  return form;
}

/** A group or an address, whose inputs are called like `address.line1`. */
const hasParts = (value: Value): value is ValueObject =>
  value instanceof Object &&
  !Array.isArray(value) &&
  !(value instanceof Date || value instanceof File) &&
  !("minorUnits" in value);

function writeInput(
  value: Value,
  { timeZone, locale }: Parameters<typeof fillInForm>[1],
): string | File | null {
  if (value === undefined || value === null) return null;
  if (value instanceof File) return value;
  if (value instanceof Date) return clockTimeOf(value.getTime(), timeZone);
  if (!(value instanceof Object)) return String(value);
  // SAFETY: A form has no lists, and `hasParts` has taken groups and addresses, so this is an amount.
  const { minorUnits, currency } = value as Money;
  return editableAmount(minorUnits, currency, locale);
}
