import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { acceptedTypes } from "./files.ts";
import { brokenLimit } from "./limits.ts";
import type { Scalar } from "./query.ts";
import { richTextProblem } from "./rich-text.ts";
import type { Field, Fields, ListItem, Value, Values } from "./types.ts";

export const isGroup = Schema.is(Schema.JsonObject);
const Block = Schema.Struct({
  id: Schema.optionalKey(Schema.NonEmptyString),
  type: Schema.NonEmptyString,
  data: Schema.JsonObject,
});
export type Block = typeof Block.Type;
const decodeBlocks = Schema.decodeUnknownOption(Schema.Array(Block), { onExcessProperty: "error" });
/** Reads the value of a `blocks` field that has been checked before. */
export const blocksIn = Schema.decodeUnknownSync(Schema.Array(Block));
const identifier = Schema.NonEmptyString.check(Schema.isTrimmed());
const isId = Schema.is(identifier);
const isIdList = Schema.is(Schema.Array(identifier).check(Schema.isUnique()));
export const isDate = Schema.is(
  Schema.String.check(
    Schema.makeFilter((text) => {
      const date = DateTime.make(text);
      return Option.isSome(date) && DateTime.formatIso(date.value) === text;
    }),
  ),
);

export const isDay = Schema.is(
  Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u),
    Schema.makeFilter((text) => {
      const day = DateTime.make(text);
      return Option.isSome(day) && DateTime.formatIsoDateUtc(day.value) === text;
    }),
  ),
);

/** Whether a plain value suits its field. Always false for a field that holds several values. */
export function isScalarValue(field: Field | ListItem, value: Value): value is Scalar {
  switch (field.type) {
    case "text":
      return Predicate.isString(value);
    case "integer":
    case "money":
      return Number.isSafeInteger(value);
    case "number":
      return Number.isFinite(value);
    case "boolean":
      return Predicate.isBoolean(value);
    case "date":
      return isDay(value);
    case "datetime":
      return isDate(value);
    case "select":
      return Predicate.isString(value) && field.options.includes(value);
    case "media":
      return isId(value);
    case "reference":
      return !field.many && isId(value);
    default:
      return false;
  }
}

export function defaultOf(field: Field) {
  return "default" in field ? field.default : undefined;
}

/** Fills the fields that were left out. `null` is an answer, so it stays. */
export function withDefaults(fields: Fields, values: Values): Values {
  const defaults = Object.entries(fields).flatMap(([name, field]) => {
    const value = defaultOf(field);
    return value === undefined ? [] : [[name, value] as const];
  });
  return { ...Object.fromEntries(defaults), ...values };
}

/** Names each field with a problem. A draft may leave required fields empty. */
export function validateValues(fields: Fields, data: Values, complete: boolean) {
  const errors = new Map<string, string>();

  function checkLimits(field: Field, value: Scalar, path: string) {
    const broken = brokenLimit(field, value);
    if (broken) errors.set(path, broken);
  }
  function visit(fields: Fields, values: Values, prefix: string) {
    for (const key of Object.keys(values)) {
      if (!Object.hasOwn(fields, key)) errors.set(prefix + key, "invalid");
    }
    for (const [key, field] of Object.entries(fields)) {
      const path = prefix + key;
      const value = Object.hasOwn(values, key) ? values[key] : undefined;
      const required = complete && field.required === true;
      if (value == null) {
        if (required) errors.set(path, "required");
        continue;
      }
      switch (field.type) {
        case "text":
          if (!Predicate.isString(value)) errors.set(path, "invalid");
          else if (required && !value.trim()) errors.set(path, "required");
          else checkLimits(field, value, path);
          break;
        case "integer":
        case "number":
        case "boolean":
        case "date":
        case "datetime":
        case "select":
        case "money":
        case "media":
          if (!isScalarValue(field, value)) errors.set(path, "invalid");
          else checkLimits(field, value, path);
          break;
        case "list":
          if (!Array.isArray(value)) errors.set(path, "invalid");
          else if (required && !value.length) errors.set(path, "required");
          else {
            for (const [index, item] of value.entries())
              if (!isScalarValue(field.of, item)) errors.set(path + "." + index, "invalid");
          }
          break;
        case "reference":
          if (!field.many) {
            if (!isId(value)) errors.set(path, "invalid");
          } else if (!isIdList(value)) errors.set(path, "invalid");
          else if (required && !value.length) errors.set(path, "required");
          break;
        case "group":
          if (isGroup(value)) visit(field.fields, value, path + ".");
          else errors.set(path, "invalid");
          break;
        case "blocks": {
          const result = decodeBlocks(value);
          if (Option.isNone(result)) {
            errors.set(path, "invalid");
            break;
          }
          if (required && !result.value.length) errors.set(path, "required");
          for (const [index, block] of result.value.entries()) {
            const blockPath = path + "." + index;
            const members = field.blocks[block.type];
            if (members && Object.hasOwn(field.blocks, block.type))
              visit(members, block.data, blockPath + ".data.");
            else errors.set(blockPath, "invalid");
          }
          break;
        }
        case "richText": {
          const problem = richTextProblem(value, required);
          if (problem) errors.set(path, problem);
          break;
        }
      }
    }
  }
  visit(fields, data, "");
  return Object.fromEntries(errors);
}

export interface MediaReference {
  readonly path: string;
  readonly id: string;
  readonly accept: readonly string[];
  readonly private: boolean;
}

/** The files that these values name, with what their fields ask for. */
export function mediaReferences(fields: Fields, data: Values) {
  const files: MediaReference[] = [];
  function visit(members: Fields, values: Values, prefix: string) {
    for (const [name, field] of Object.entries(members)) {
      const value = values[name];
      if (value == null) continue;
      const path = prefix + name;
      if (field.type === "media" && isId(value))
        files.push({
          path,
          id: value,
          accept: acceptedTypes(field),
          private: field.private === true,
        });
      if (field.type === "group" && isGroup(value)) visit(field.fields, value, path + ".");
      if (field.type === "blocks") {
        const blocks = decodeBlocks(value);
        if (Option.isNone(blocks)) continue;
        for (const [index, block] of blocks.value.entries()) {
          const members = field.blocks[block.type];
          if (members && Object.hasOwn(field.blocks, block.type))
            visit(members, block.data, path + "." + index + ".data.");
        }
      }
    }
  }
  visit(fields, data, "");
  return files;
}
