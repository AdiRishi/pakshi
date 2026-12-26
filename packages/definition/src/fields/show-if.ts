import type { Where } from "../site/site.ts";
import type { Json } from "../wire/wire.ts";
import type { FieldDefinition, Fields } from "./fields.ts";

type Scalar = string | number;

const isText = (value: Json | undefined) => typeof value === "string";
const isNumber = (value: Json | undefined) => typeof value === "number";
const isList = (value: Json | undefined): value is readonly Json[] => Array.isArray(value);
const isObject = (value: Json | undefined): value is { readonly [key: string]: Json } =>
  value === Object(value) && !isList(value);

/** A value as the database compares it: a tick as 1, an amount in its smallest unit, a time in milliseconds. */
function scalarOf(value: Json | undefined): Scalar | null {
  if (isText(value) || isNumber(value)) return value;
  if (value === true || value === false) return Number(value);
  if (!isObject(value)) return null;
  if (isList(value.$money) && isNumber(value.$money[0])) return value.$money[0];
  const time = isText(value.$date) ? Date.parse(value.$date) : Number.NaN;
  return Number.isNaN(time) ? null : time;
}

/** SQLite only knows the capitals from A to Z, and a page must show what a filter finds. */
const lower = (text: string) => text.replaceAll(/[A-Z]+/gu, (letters) => letters.toLowerCase());

function passes(operator: string, value: Json | undefined, bound: Json) {
  if (operator === "has") return isList(value) && value.includes(bound);
  const [own, other] = [scalarOf(value), scalarOf(bound)];
  if (operator === "not") return own !== other;
  if (own === null) return false;
  if (operator === "in") return isList(bound) && bound.some((one) => scalarOf(one) === own);
  if (other === null) return false;
  switch (operator) {
    case "contains":
      return lower(String(own)).includes(lower(String(other)));
    case "lt":
      return own < other;
    case "lte":
      return own <= other;
    case "gt":
      return own > other;
    case "gte":
      return own >= other;
    default:
      throw new Error(`There is no "${operator}" in a condition.`);
  }
}

const isWrapped = (value: { readonly [key: string]: Json }) =>
  "$date" in value || "$money" in value;

/** Whether some values fit a condition, as the database would say for what is saved. */
const fits = (where: Where, read: (name: string) => Json | undefined) =>
  Object.entries(where).every(([name, wanted]) => {
    const value = read(name);
    if (isObject(wanted) && !isWrapped(wanted))
      return Object.entries(wanted).every(([operator, bound]) => passes(operator, value, bound));
    return scalarOf(value) === scalarOf(wanted);
  });

/** What a field has while nobody has given it a value. */
export function startOf(field: FieldDefinition): Json {
  if ("default" in field && field.default !== undefined) return field.default;
  if ("optional" in field && field.optional) return null;
  if (field.kind === "boolean") return false;
  if (field.kind === "group")
    return Object.fromEntries(
      Object.entries(field.fields).map(([name, inside]) => [name, startOf(inside)]),
    );
  const holdsMany =
    field.kind === "list" || field.kind === "blocks" || ("many" in field && field.many === true);
  return holdsMany ? [] : null;
}

/**
 * The fields that `showIf` hides at the moment. `read` gives a value in wire form. A condition can
 * name a field that is hidden itself, and then that one counts as empty.
 */
export function hiddenFields(
  fields: Fields,
  showIf: { readonly [field: string]: Where },
  read: (name: string) => Json | undefined,
): ReadonlySet<string> {
  const isShown = (name: string): boolean => {
    const condition = showIf[name];
    return !condition || fits(condition, valueOf);
  };
  const valueOf = (name: string): Json => {
    const field = fields[name];
    if (!field || !isShown(name)) return null;
    const isOptional = "optional" in field && field.optional === true;
    return read(name) ?? (isOptional ? null : startOf(field));
  };
  return new Set(Object.keys(fields).filter((name) => !isShown(name)));
}
