import type { Where } from "../site/site.ts";
import type { Json } from "../wire/wire.ts";
import { isOptional, type FieldDefinition, type Fields } from "./fields.ts";
import { foldText } from "./fold-text.ts";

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

const equals = (value: Json, wanted: Json) =>
  wanted === null ? value === null : scalarOf(value) === scalarOf(wanted);

function passes(operator: string, value: Json, bound: Json) {
  if (operator === "has") return isList(value) && value.includes(bound);
  if (operator === "not") return !equals(value, bound);
  const [own, other] = [scalarOf(value), scalarOf(bound)];
  if (own === null) return false;
  if (operator === "in") return isList(bound) && bound.some((one) => scalarOf(one) === own);
  if (other === null) return false;
  switch (operator) {
    case "contains":
      return foldText(String(own)).includes(foldText(String(other)));
    case "startsWith":
      return foldText(String(own)).startsWith(foldText(String(other)));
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
const fits = (where: Where, read: (name: string) => Json) =>
  Object.entries(where).every(([name, wanted]) => {
    const value = read(name);
    if (isObject(wanted) && !isWrapped(wanted))
      return Object.entries(wanted).every(([operator, bound]) => passes(operator, value, bound));
    return equals(value, wanted);
  });

/** What a field has while nobody has given it a value. */
export function startOf(field: FieldDefinition): Json {
  if ("default" in field && field.default !== undefined) return field.default;
  if (isOptional(field)) return null;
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
    return read(name) ?? (isOptional(field) ? null : startOf(field));
  };
  return new Set(Object.keys(fields).filter((name) => !isShown(name)));
}
