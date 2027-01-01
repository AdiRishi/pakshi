import { type FieldDefinition, type FieldKind, type Fields, startOf } from "@repo/definition";
import { isMinorUnits } from "@repo/definition/numbers";
import {
  wireDate,
  wireMoney,
  type Json,
  type StoredFile,
  type StoredImage,
  type Transcript,
} from "@repo/definition/wire";
import { authorError } from "@repo/module/site";
import type {
  Money,
  RichTextDocument,
  RichTextNode,
  StoredRichText,
  JsonObject,
  Value,
  ValueObject,
} from "@repo/module/site";

import { problemWith, RefusalError } from "../refusal.ts";
import { isNow } from "../time.ts";
import { currentOption } from "./current-option.ts";

/** A visitor can have made up the name, in a form that the site passes on. So the log keeps this out. */
class UnknownName extends Error {
  override readonly name = "UnknownName";
}

type Item = ValueObject & { readonly id?: string };
type Definition<Kind extends FieldKind> = Extract<FieldDefinition, { kind: Kind }>;

/** What each kind of field is on the site's side. The kinds that aren't here are already JSON. */
interface Written {
  readonly money: Money;
  readonly amount: Money;
  readonly price: { readonly [currency: string]: Money };
  readonly datetime: Date;
  readonly image: File | StoredImage;
  readonly file: File | StoredFile;
  readonly transcript: File | Transcript;
  readonly richText: StoredRichText;
  readonly group: ValueObject;
  readonly json: Json;
  readonly list: readonly Item[];
  readonly blocks: readonly (Item & { readonly type: string })[];
}

interface Place {
  /** Such as "referrals.family", for messages. */
  readonly name: string;
  /** Collects the uploads. Each one is named by its place here. */
  readonly files: File[];
  /** Workflow starts bypass the Runtime, so the SDK fills in omitted fields and checks choices. */
  readonly workflow?: boolean;
}

type Encoders = {
  readonly [Kind in keyof Written]: (
    value: Written[Kind],
    field: Definition<Kind>,
    place: Place,
  ) => Json;
};

const attach = (file: File, { files }: Place) => ({ $file: files.push(file) - 1 });

const encoders: Encoders = {
  money: (amount, { currency }, place) => encodeAmount(amount, [currency], place),
  amount: (amount, { currencies }, place) => encodeAmount(amount, currencies, place),
  price: (amounts, { currencies }, place) =>
    Object.fromEntries(
      Object.entries(amounts).map(([name, amount]) => [
        name,
        encodeAmount(
          amount,
          currencies.filter((one) => one === name),
          place,
        ),
      ]),
    ),
  datetime: (date, _field, place) => encodeDate(date, place.name),
  image: (image, _field, place) =>
    image instanceof File ? attach(image, place) : { $image: { ...image } },
  file: (file, _field, place) =>
    file instanceof File ? attach(file, place) : { $stored: { ...file } },
  transcript: (transcript, _field, place) =>
    transcript instanceof File ? attach(transcript, place) : { $transcript: { ...transcript } },
  richText: ({ document, plain }, { blocks = {} }, place) => ({
    $text: { document: encodeNode(document, blocks, place), plain },
  }),
  group: (values, { fields }, place) => encodeFields(fields, values, place),
  json: (value) => ({ $json: value }),
  list: (items, { fields }, place) =>
    items.map(({ id, ...values }) => ({
      ...idOf(id, place),
      ...encodeFields(fields, values, place),
    })),
  blocks: (items, { types }, place) =>
    items.map(({ id, type, ...values }) => ({
      ...idOf(id, place),
      type,
      ...encodeFields(fieldsOf(types, type, place), values, place),
    })),
};

const idOf = (id: string | undefined, { workflow }: Place) =>
  id === undefined && !workflow ? {} : { id: id ?? crypto.randomUUID() };

function fieldsOf(types: { readonly [name: string]: Fields }, type: string, { name }: Place) {
  const fields = types[type];
  if (!fields) throw new UnknownName(`${name} has no block "${type}".`);
  return fields;
}

function encodeNode(
  node: RichTextDocument | RichTextNode,
  blocks: { readonly [name: string]: Fields },
  place: Place,
): Json {
  if (node.type === "image")
    return {
      ...node,
      attrs: { image: encoders.image(node.attrs.image, { kind: "image" }, place) },
    };
  if (node.type === "block") {
    const { id, block, values } = node.attrs;
    const encoded = encodeFields(fieldsOf(blocks, block, place), values, place);
    return { ...node, attrs: { id, block, values: encoded } };
  }
  const { content, ...rest } = "content" in node ? node : { ...node, content: undefined };
  if (!content) return rest;
  return { ...rest, content: content.map((inner) => encodeNode(inner, blocks, place)) };
}

export function encodeMoney({ minorUnits, currency }: Money) {
  return wireMoney(minorUnits, currency);
}

const refusal = (name: string, message: string, what: "amount" | "date") =>
  new RefusalError({
    code: "invalid",
    message,
    fix: `Check the ${what} for ${name} before you save it.`,
    problems: [problemWith(name.slice(name.lastIndexOf(".") + 1), message)],
  });

/**
 * A text that no amount could be read from goes on as it is, and the Runtime says at its field what is
 * wrong. It also checks the currency. Nobody reads the start of a workflow after this, so that one is
 * checked here.
 */
function encodeAmount(
  amount: Money | string,
  currencies: readonly string[],
  { name, workflow }: Place,
): Json {
  const isText = typeof amount === "string";
  if (isText && !workflow) return amount;
  const isWrong =
    isText ||
    !isMinorUnits(amount.minorUnits) ||
    (workflow && !currencies.includes(amount.currency));
  if (!isWrong) return encodeMoney(amount);
  const where = currencies.length ? ` in ${currencies.join(" or ")}` : "";
  throw refusal(name, `This isn't an amount${where}.`, "amount");
}

function encodeDate(date: Date, name: string) {
  if (!Number.isNaN(date.getTime())) return wireDate(date);
  throw refusal(name, "This isn't a date.", "date");
}

function encodeValue(field: FieldDefinition, value: Value, place: Place): Json {
  if (value === undefined || value === null) return null;
  // SAFETY: The types of `site` only let in what the field's kind takes, and the Runtime checks it again.
  const encode = encoders[field.kind as keyof Written] as
    | ((value: Value, field: FieldDefinition, place: Place) => Json)
    | undefined;
  // SAFETY: A kind without an encoder holds JSON.
  return encode ? encode(value, field, place) : (value as Json);
}

function workflowSelection(field: Definition<"select">, value: Json, path: string): Json {
  if (value === null && field.optional) return null;
  const offered = (option: Json) =>
    typeof option === "string" && currentOption(field.options, option) !== undefined;
  if (!field.many && offered(value)) return value;
  let message = `Choose from the current options for ${path}.`;
  if (field.many && Array.isArray(value)) {
    const choices = [...new Set<Json>(value)];
    if (!field.optional && !choices.length) message = `Choose at least one option for ${path}.`;
    else if (field.max !== undefined && choices.length > field.max)
      message = `Choose at most ${field.max} for ${path}.`;
    else if (choices.every(offered)) return choices;
  }
  throw new RefusalError({ code: "invalid", message, problems: [problemWith(path, message)] });
}

/** Writes values as their fields say. What is `undefined` was left out. */
export function encodeFields(fields: Fields, values: ValueObject, place: Place) {
  const { name, workflow } = place;
  const encoded: { [field: string]: Json } = workflow
    ? Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, startOf(field)]))
    : {};
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    const field = fields[key];
    if (!field) throw new UnknownName(`${name} has no field "${key}".`);
    encoded[key] = encodeValue(field, value, { ...place, name: `${name}.${key}` });
  }
  if (workflow) {
    for (const [key, field] of Object.entries(fields)) {
      if (field.kind === "select")
        encoded[key] = workflowSelection(field, encoded[key] ?? null, `${name}.${key}`);
    }
  }
  return encoded;
}

/** Writes values that can't bring an upload, because no record keeps them. */
export function encodeInput(
  name: string,
  fields: Fields,
  values: ValueObject,
  { workflow = false }: Pick<Place, "workflow"> = {},
) {
  const files: File[] = [];
  const encoded = encodeFields(fields, values, { name, files, workflow });
  if (files.length) {
    const rule = "can only have files that are saved. Save them in a record first.";
    throw authorError(`This input ${rule}`, new Error(`${name} ${rule}`));
  }
  return encoded;
}

/** Writes the values of a whole record, which can say whose it is beside its fields. */
export const encodeRecord = (
  fields: Fields,
  { accountId, ...values }: ValueObject,
  place: Place,
) => ({
  ...encodeFields(fields, values, place),
  // SAFETY: It is an ID, and the Runtime refuses anything else.
  ...(accountId !== undefined && { accountId: accountId as string }),
});

const isMoney = (value: ValueObject): value is ValueObject & Money =>
  "minorUnits" in value && "currency" in value;

/** A filter relative to site.now() asks the same question on the next request. */
export const relativeDates = new WeakSet<object>();

function encodeTest(name: string, value: Value): Json {
  if (value === undefined)
    throw new UnknownName(`The filter ${name} is undefined. Leave it out to match all.`);
  if (value instanceof Date) {
    const date = encodeDate(value, name);
    if (isNow(value) && /\.(?:gt|gte|lt|lte)$/u.test(name)) relativeDates.add(date);
    return date;
  }
  if (Array.isArray(value)) return value.map((one: Value) => encodeTest(name, one));
  if (!(value instanceof Object)) return value;
  // SAFETY: Dates and lists are gone, so this is an amount or a test such as `{ gte: 2 }`.
  const test = value as ValueObject;
  return isMoney(test) ? encodeMoney(test) : encodeFilter(name, test);
}

/** Writes a `where`, an `if` or the `when` of a button. `name` is the collection. */
export const encodeFilter = (name: string, filter: ValueObject): JsonObject =>
  Object.fromEntries(
    Object.entries(filter).map(([field, value]) => [field, encodeTest(`${name}.${field}`, value)]),
  );
