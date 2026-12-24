import type { Field, Fields, Value, Values } from "@pakshi/staff";
import { brokenLimit } from "@repo/fields/site";
import { z } from "zod/mini";

import { moneyInput, parseMoney } from "../money.ts";
import { isBlankDocument, RichText } from "./document.ts";

/** The key is the block's ID, by which the site recognises a block that was moved or edited. */
export type Block =
  | { key: string; type: string; known: true; data: Inputs }
  /** The site no longer declares this block type, so Studio keeps its data untouched. */
  | { key: string; type: string; known: false; data: Values };

interface InputValues {
  text: string;
  media: string;
  /** An ISO 8601 instant, or an empty string. */
  datetime: string;
  /** A calendar day as YYYY-MM-DD, or an empty string. */
  date: string;
  select: string;
  /** Exactly what the author typed, so a half-typed number survives. */
  number: string;
  integer: string;
  /** In the currency's main unit, such as pounds. */
  money: string;
  /** One item on each line. */
  list: string;
  boolean: boolean;
  /** `unreadable` holds a document with formatting this editor would destroy. */
  richText: { document?: RichText; unreadable?: Value };
  reference: readonly string[];
  group: Inputs;
  blocks: readonly Block[];
}

type InputType = keyof InputValues;
export type InputOf<Type extends InputType> = {
  readonly type: Type;
  readonly field: Extract<Field, { type: Type }>;
  readonly value: InputValues[Type];
};

/** A field's definition together with what the author has entered in it. */
export type Input = { [Type in InputType]: InputOf<Type> }[InputType];
export interface Inputs {
  readonly [name: string]: Input;
}

const Text = z.catch(z.string(), "");
const Lines = z.catch(z.array(z.union([z.string(), z.number()])), []);
const Amount = z.catch(z.optional(z.number()), undefined);
const Flag = z.catch(z.boolean(), false);
const NumberText = z.catch(z.pipe(z.number(), z.transform(String)), "");
const Ids = z.catch(
  z.union([
    z.array(z.string()),
    z.pipe(
      z.string(),
      z.transform((id) => [id]),
    ),
  ]),
  [],
);
const Group = z.catch(z.record(z.string(), z.json()), {});
const Blocks = z.catch(
  z.array(z.object({ id: z.optional(z.string()), type: z.string(), data: Group })),
  [],
);

function decodeRichText(value: Value | undefined): InputValues["richText"] {
  if (value === undefined || value === null) return {};
  const parsed = RichText.safeParse(value);
  return parsed.success ? { document: parsed.data } : { unreadable: value };
}

function decodeInput(field: Field, value: Value | undefined): Input {
  switch (field.type) {
    case "text":
      return { type: field.type, field, value: Text.parse(value) };
    case "media":
      return { type: field.type, field, value: Text.parse(value) };
    case "datetime":
      return { type: field.type, field, value: Text.parse(value) };
    case "date":
      return { type: field.type, field, value: Text.parse(value) };
    case "select":
      return { type: field.type, field, value: Text.parse(value) };
    case "number":
      return { type: field.type, field, value: NumberText.parse(value) };
    case "integer":
      return { type: field.type, field, value: NumberText.parse(value) };
    case "money": {
      const amount = Amount.parse(value);
      const text = amount === undefined ? "" : moneyInput(amount, field.currency);
      return { type: field.type, field, value: text };
    }
    case "list":
      return { type: field.type, field, value: Lines.parse(value).join("\n") };
    case "boolean":
      return { type: field.type, field, value: Flag.parse(value) };
    case "richText":
      return { type: field.type, field, value: decodeRichText(value) };
    case "reference":
      return { type: field.type, field, value: Ids.parse(value) };
    case "group":
      return { type: field.type, field, value: decode(field.fields, Group.parse(value)) };
    case "blocks":
      return {
        type: field.type,
        field,
        value: Blocks.parse(value).map(({ id, type, data }) => {
          const fields = Object.hasOwn(field.blocks, type) ? field.blocks[type] : undefined;
          const key = id ?? crypto.randomUUID();
          return fields
            ? { key, type, known: true, data: decode(fields, data) }
            : { key, type, known: false, data };
        }),
      };
  }
}

export function decode(fields: Fields, values: Values): Inputs {
  return Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [name, decodeInput(field, values[name])]),
  );
}

function parseNumber(text: string) {
  const entered = text.trim().replace(",", ".");
  return entered ? Number(entered) : undefined;
}

type Numeric = InputOf<"number" | "integer" | "money">;

function readNumber({ field, value }: Numeric) {
  if (field.type === "money") return parseMoney(value, field.currency);
  const number = parseNumber(value);
  const valid = field.type === "integer" ? Number.isSafeInteger(number) : Number.isFinite(number);
  return valid ? number : undefined;
}

function readLines({ field, value }: InputOf<"list">): Value {
  const lines = value.split("\n").map((line) => line.trim());
  const items = lines.filter(Boolean);
  if (field.of.type !== "number" && field.of.type !== "integer") return items;
  // An item that is not a number is sent as typed, so the site can say what is wrong.
  return items.map((item) => {
    const number = parseNumber(item);
    return Number.isFinite(number) && number !== undefined ? number : item;
  });
}

export function isBlank(input: Input): boolean {
  switch (input.type) {
    case "boolean":
      return !input.value;
    case "richText":
      return (
        input.value.unreadable === undefined &&
        (!input.value.document || isBlankDocument(input.value.document))
      );
    case "reference":
    case "blocks":
      return input.value.length === 0;
    case "group": {
      const inner = Object.values(input.value);
      // A group of checkboxes is complete even when nothing is checked.
      return inner.some(({ type }) => type !== "boolean") && inner.every(isBlank);
    }
    default:
      return !input.value.trim();
  }
}

function encodeInput(input: Input, withIds: boolean): Value | undefined {
  if (input.type === "boolean") return input.value;
  if (isBlank(input)) return undefined;
  switch (input.type) {
    case "number":
    case "integer":
    case "money":
      return readNumber(input);
    case "list":
      return readLines(input);
    case "richText":
      return input.value.unreadable ?? input.value.document;
    case "reference":
      return input.field.many ? input.value : input.value[0];
    case "group":
      return encode(input.value, withIds);
    case "blocks":
      return input.value.map((block) => ({
        ...(withIds && { id: block.key }),
        type: block.type,
        data: block.known ? encode(block.data, withIds) : block.data,
      }));
    default:
      return input.value;
  }
}

/** What staff can change. The site refuses a value for a field that only its own code sets. */
export const editable = (inputs: Inputs): Inputs =>
  Object.fromEntries(Object.entries(inputs).filter(([, { field }]) => !field.readOnly));

/** Leaves blank fields out, so an untouched field and a cleared one are the same. */
export function encode(inputs: Inputs, withIds = true): Values {
  const values: Record<string, Value> = {};
  for (const [name, input] of Object.entries(inputs)) {
    const value = encodeInput(input, withIds);
    if (value !== undefined) values[name] = value;
  }
  return values;
}

export function sameInput(a: Input | undefined, b: Input | undefined) {
  return JSON.stringify(a && encodeInput(a, false)) === JSON.stringify(b && encodeInput(b, false));
}

export function sameInputs(a: Inputs, b: Inputs) {
  return JSON.stringify(encode(a, false)) === JSON.stringify(encode(b, false));
}

/** Copies a value under fresh block keys, so two languages never share an identity. */
export function copyInput(input: Input): Input {
  return decodeInput(input.field, encodeInput(input, false));
}

export function blankInputs(fields: Fields) {
  return decode(fields, {});
}

/** What a form starts with. A default is only a suggestion until staff save it. */
export function newInputs(fields: Fields) {
  return decode(
    fields,
    Object.fromEntries(
      Object.entries(fields).flatMap(([name, field]) =>
        "default" in field && field.default !== undefined ? [[name, field.default]] : [],
      ),
    ),
  );
}

export type Limit = NonNullable<ReturnType<typeof brokenLimit>>;
export type Problem =
  | "required"
  | "number"
  | "invalid"
  | "unique"
  | "reference"
  | "media"
  | "readOnly"
  | Limit
  | "other";
export type Problems = ReadonlyMap<string, Problem>;

const Rejection = z.catch(
  z.enum([
    "required",
    "invalid",
    "unique",
    "reference",
    "media",
    "readOnly",
    "min",
    "max",
    "minLength",
    "maxLength",
    "other",
  ]),
  "other",
);

export function readRejections(errors: Readonly<Record<string, string>>): Problems {
  return new Map(Object.entries(errors).map(([path, code]) => [path, Rejection.parse(code)]));
}

function findBrokenLimit(input: Input) {
  switch (input.type) {
    case "number":
    case "integer":
    case "money": {
      const amount = readNumber(input);
      return amount === undefined ? undefined : brokenLimit(input.field, amount);
    }
    case "text":
    case "date":
    case "datetime":
      return brokenLimit(input.field, input.value);
    default:
      return undefined;
  }
}

/** A draft may be incomplete, so missing answers only count when it is about to go live. */
export function findProblems(inputs: Inputs, goingLive: boolean) {
  const problems = new Map<string, Problem>();

  function visit(entries: Inputs, prefix: string) {
    for (const [name, input] of Object.entries(entries)) {
      const path = prefix + name;
      const blank = isBlank(input);
      if (goingLive && blank && input.field.required && input.type !== "boolean") {
        problems.set(path, input.field.readOnly ? "readOnly" : "required");
        continue;
      }
      if (
        (input.type === "number" || input.type === "integer" || input.type === "money") &&
        !blank &&
        readNumber(input) === undefined
      ) {
        problems.set(path, "number");
      }
      const limit = blank || input.field.readOnly ? undefined : findBrokenLimit(input);
      if (limit) problems.set(path, limit);
      if (input.type === "group" && !blank) visit(input.value, `${path}.`);
      if (input.type === "blocks") {
        for (const [index, block] of input.value.entries()) {
          if (block.known) visit(block.data, `${path}.${index}.data.`);
        }
      }
    }
  }

  visit(inputs, "");
  return problems;
}

export function imageFields(input: Input) {
  const images = new Map<string, string>();
  function visit(field: Input, path: string) {
    if (field.type === "media" && field.value) images.set(path, field.value);
    if (field.type === "group") fields(field.value, path);
    if (field.type === "blocks")
      field.value.forEach((block, index) => {
        if (block.known) fields(block.data, `${path}.${index}.${block.type}`);
      });
  }
  function fields(group: Inputs, path: string) {
    for (const [name, field] of Object.entries(group)) visit(field, `${path}.${name}`);
  }
  visit(input, "");
  return images;
}

export function imagesIn(input: Input) {
  return [...imageFields(input).values()];
}

/** Whether a problem sits at this path or anywhere inside it. */
export function hasProblem(problems: Problems, path: string) {
  return problems.keys().some((key) => key === path || key.startsWith(`${path}.`));
}
