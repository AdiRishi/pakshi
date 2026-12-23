import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { richTextProblem } from "./rich-text.ts";
import type { ContentConfig, Fields, Values } from "./types.ts";

const isGroup = Schema.is(Schema.JsonObject);
const decodeBlocks = Schema.decodeUnknownOption(
  Schema.Array(Schema.Struct({ type: Schema.NonEmptyString, data: Schema.JsonObject })),
  { onExcessProperty: "error" },
);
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

export function validateValues(
  config: ContentConfig,
  collection: string,
  data: Values,
  publishing: boolean,
) {
  const definition = config.collections[collection];
  const errors = new Map<string, string>();

  function visit(fields: Fields, values: Values, prefix: string) {
    for (const key of Object.keys(values)) {
      if (!Object.hasOwn(fields, key)) errors.set(prefix + key, "invalid");
    }
    for (const [key, field] of Object.entries(fields)) {
      const path = prefix + key;
      const value = Object.hasOwn(values, key) ? values[key] : undefined;
      const required = publishing && field.required === true;
      if (value == null) {
        if (required) errors.set(path, "required");
        continue;
      }
      switch (field.type) {
        case "text":
          if (!Predicate.isString(value)) errors.set(path, "invalid");
          else if (required && !value.trim()) errors.set(path, "required");
          break;
        case "datetime":
          if (!isDate(value)) errors.set(path, "invalid");
          break;
        case "number":
          if (!Number.isFinite(value)) errors.set(path, "invalid");
          break;
        case "boolean":
          if (!Predicate.isBoolean(value)) errors.set(path, "invalid");
          break;
        case "media":
          if (!isId(value)) errors.set(path, "invalid");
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
  if (definition && Object.hasOwn(config.collections, collection))
    visit(definition.fields, data, "");
  else errors.set("collection", "invalid");
  return Object.fromEntries(errors);
}

export function mediaReferences(fields: Fields, data: Values) {
  const assets = new Map<string, string>();
  function visit(members: Fields, values: Values, prefix: string) {
    for (const [name, field] of Object.entries(members)) {
      const value = values[name];
      if (value == null) continue;
      const path = prefix + name;
      if (field.type === "media" && isId(value)) assets.set(path, value);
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
  return assets;
}
