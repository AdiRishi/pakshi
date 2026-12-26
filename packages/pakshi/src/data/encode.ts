import { type FieldDefinition, type FieldKind, type Fields } from "@repo/definition";
import {
  wireDate,
  wireMoney,
  type Json,
  type StoredFile,
  type StoredImage,
  type Transcript,
} from "@repo/definition/wire";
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
  /** Writes defaults and `null` for what was left out. The Runtime does it for what it saves. */
  readonly fillIn?: boolean;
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
  money: ({ minorUnits, currency }) => wireMoney(minorUnits, currency),
  amount: ({ minorUnits, currency }) => wireMoney(minorUnits, currency),
  price: (amounts) =>
    Object.fromEntries(
      Object.entries(amounts).map(([name, { minorUnits, currency }]) => [
        name,
        wireMoney(minorUnits, currency),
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

const idOf = (id: string | undefined, { fillIn }: Place) =>
  id === undefined && !fillIn ? {} : { id: id ?? crypto.randomUUID() };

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

function encodeDate(date: Date, name: string) {
  if (!Number.isNaN(date.getTime())) return wireDate(date);
  const message = "This isn't a date.";
  throw new RefusalError({
    code: "invalid",
    message,
    fix: `Check the date for ${name} before you save it.`,
    problems: [problemWith(name.slice(name.lastIndexOf(".") + 1), message)],
  });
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

/** What a field holds that was left out, for whoever reads it. */
function leftOut(field: FieldDefinition): Json {
  if ("default" in field && field.default !== undefined) return field.default;
  if (field.kind === "boolean") return false;
  if (field.kind === "group" && !field.optional)
    return Object.fromEntries(
      Object.entries(field.fields).map(([name, inside]) => [name, leftOut(inside)]),
    );
  const isList = field.kind === "list" || field.kind === "blocks";
  return isList || ("many" in field && field.many === true) ? [] : null;
}

/** Writes values as their fields say. What is `undefined` was left out. */
export function encodeFields(fields: Fields, values: ValueObject, place: Place) {
  const { name, fillIn } = place;
  const encoded: { [field: string]: Json } = fillIn
    ? Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, leftOut(field)]))
    : {};
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    const field = fields[key];
    if (!field) throw new UnknownName(`${name} has no field "${key}".`);
    encoded[key] = encodeValue(field, value, { ...place, name: `${name}.${key}` });
  }
  return encoded;
}

/** Writes values that can't bring an upload, because no record keeps them. */
export function encodeInput(
  name: string,
  fields: Fields,
  values: ValueObject,
  { fillIn = false }: Pick<Place, "fillIn"> = {},
) {
  const files: File[] = [];
  const encoded = encodeFields(fields, values, { name, files, fillIn });
  if (files.length)
    throw new Error(`${name} can only have files that are saved. Save them in a record first.`);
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

function encodeTest(name: string, value: Value): Json {
  if (value === undefined)
    throw new UnknownName(`The filter ${name} is undefined. Leave it out to match all.`);
  if (value instanceof Date) return encodeDate(value, name);
  if (Array.isArray(value)) return value.map((one: Value) => encodeTest(name, one));
  if (!(value instanceof Object)) return value;
  // SAFETY: Dates and lists are gone, so this is an amount or a test such as `{ gte: 2 }`.
  const test = value as ValueObject;
  return isMoney(test) ? wireMoney(test.minorUnits, test.currency) : encodeFilter(name, test);
}

/** Writes a `where`, an `if` or the `when` of a button. `name` is the collection. */
export const encodeFilter = (name: string, filter: ValueObject): JsonObject =>
  Object.fromEntries(
    Object.entries(filter).map(([field, value]) => [field, encodeTest(`${name}.${field}`, value)]),
  );
