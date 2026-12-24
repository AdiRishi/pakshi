import type { Scalar } from "./query.js";
import type { Field, Limit, Limits } from "./types.js";

const names: readonly string[] = ["min", "max", "minLength", "maxLength"] satisfies Limit[];

/** The limits that this field sets. */
export const limitsOf = (field: Field): Limits =>
  Object.fromEntries(Object.entries(field).filter(([name]) => names.includes(name)));

/** Names the limit that a value of the right type breaks. Blank text counts as missing. */
export function brokenLimit(field: Field, value: Scalar): Limit | undefined {
  const { min, max, minLength = 0, maxLength = Infinity } = limitsOf(field);
  if (field.type === "text") {
    const text = String(value);
    if (text.length > maxLength) return "maxLength";
    return text.trim() && text.length < minLength ? "minLength" : undefined;
  }
  const isTime = field.type === "date" || field.type === "datetime";
  const measure = (item: Scalar) => (isTime ? Date.parse(String(item)) : Number(item));
  if (min !== undefined && measure(value) < measure(min)) return "min";
  if (max !== undefined && measure(value) > measure(max)) return "max";
}
