import type { Filters } from "./query.js";
import type { Fields, Value, Values } from "./types.js";

export type Encodable = Value | Date | undefined | readonly Encodable[] | EncodableValues;

interface EncodableValues {
  readonly [name: string]: Encodable;
}

function isPlain(value: Encodable): value is EncodableValues {
  return value instanceof Object && !(value instanceof Date) && !Array.isArray(value);
}

function isList(value: Encodable): value is readonly Encodable[] {
  return Array.isArray(value);
}

function encode(value: Encodable): Value | undefined {
  if (value instanceof Date) return value.toISOString();
  if (isList(value)) return value.map((item) => encode(item) ?? null);
  return isPlain(value) ? encodeValues(value) : value;
}

/** Prepares values for the Runtime. A key set to `undefined` is the same as a missing one. */
export function encodeValues(values: EncodableValues): Values {
  const encoded: Record<string, Value> = {};
  for (const [name, value] of Object.entries(values)) {
    const result = encode(value);
    if (result !== undefined) encoded[name] = result;
  }
  return encoded;
}

/** An undefined filter would vanish on the way to the Runtime and match every record. */
export function encodeFilters(collection: string, filters: EncodableValues) {
  for (const [name, value] of Object.entries(filters)) {
    const bounds = isPlain(value) ? Object.values(value) : [];
    if (value === undefined || bounds.includes(undefined))
      throw new Error(`The filter ${collection}.${name} is undefined. Leave it out to match all.`);
  }
  // SAFETY: Filter types only allow plain values and comparisons, and the Runtime checks them.
  return encodeValues(filters) as Filters;
}

export type Decoded = Value | Date | readonly Decoded[] | DecodedValues;
export interface DecodedValues {
  [name: string]: Decoded;
}

function isValues(value: Value | undefined): value is Values {
  return value instanceof Object && !Array.isArray(value);
}

// oxlint-disable-next-line anti-slop/no-runtime-typeof -- The SDK installs without a schema library.
const isText = (value: Value | undefined): value is string => typeof value === "string";

function moment(value: Value) {
  if (!isText(value)) throw new Error("Invalid datetime.");
  return new Date(value);
}

/** Turns stored datetimes back into `Date` and leaves out fields without a value. */
export function decodeValues(fields: Fields, values: Values): DecodedValues {
  const decoded: DecodedValues = { ...values };
  for (const [name, field] of Object.entries(fields)) {
    const value = values[name];
    if (value === undefined || field.type === "reference") continue;
    if (value === null) {
      delete decoded[name];
      continue;
    }
    if (field.type === "datetime") decoded[name] = moment(value);
    if (field.type === "list" && field.of.type === "datetime" && Array.isArray(value))
      decoded[name] = value.map(moment);
    if (field.type === "group" && isValues(value))
      decoded[name] = decodeValues(field.fields, value);
    if (field.type === "blocks" && Array.isArray(value)) {
      decoded[name] = value.map((block: Value) => {
        if (!isValues(block) || !isValues(block.data) || !isText(block.type))
          throw new Error("Invalid block.");
        const members = field.blocks[block.type];
        if (!members) throw new Error("Unknown block.");
        return { ...block, data: decodeValues(members, block.data) };
      });
    }
  }
  return decoded;
}
