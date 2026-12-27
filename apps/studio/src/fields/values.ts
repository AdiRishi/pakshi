import { hasParts, startOf, type FieldDefinition, type Fields } from "@repo/definition";
import { type Json, type StoredFile, type StoredImage } from "@repo/definition/wire";
import * as z from "zod/mini";

/** Values by the name of their field, as they cross between Studio and the Runtime. */
export type Values = Readonly<Record<string, Json>>;

const reader =
  <Value>(schema: z.ZodMiniType<Value>) =>
  (value: Json | undefined) =>
    z.safeParse(schema, value).data;

const Json = z.json();
const JsonObject = z.record(z.string(), Json);

const readImageValue = reader(
  z.object({
    $image: z.object({
      id: z.string(),
      url: z._default(z.string(), ""),
      alt: z._default(z.string(), ""),
      width: z._default(z.number(), 0),
      height: z._default(z.number(), 0),
      focus: z._default(z.object({ x: z.number(), y: z.number() }), { x: 0.5, y: 0.5 }),
    }),
  }),
);
export const readImage = (value: Json | undefined): StoredImage | undefined =>
  readImageValue(value)?.$image;

const readFileValue = reader(
  z.object({
    $stored: z.object({
      id: z.string(),
      url: z.string(),
      name: z.string(),
      type: z.string(),
      bytes: z.number(),
    }),
  }),
);
export const readFile = (value: Json | undefined): StoredFile | undefined =>
  readFileValue(value)?.$stored;

const readDateValue = reader(z.object({ $date: z.string() }));
/** Milliseconds since 1970. */
export function readMoment(value: Json | undefined) {
  const time = Date.parse(readDateValue(value)?.$date ?? "");
  return Number.isNaN(time) ? undefined : time;
}

const readMoneyValue = reader(z.object({ $money: z.tuple([z.number(), z.string()]) }));
export const readMoney = (value: Json | undefined) => readMoneyValue(value)?.$money;
const readPriceValue = reader(
  z.record(z.string(), z.object({ $money: z.tuple([z.number(), z.string()]) })),
);
/**
 * The amounts of a price by their currency. Those in a currency that the website has dropped are
 * apart, because they only stay until somebody saves again.
 */
export function readPrice(currencies: readonly string[], value: Json | undefined) {
  const all = Object.entries(readPriceValue(value) ?? {});
  return {
    amounts: Object.fromEntries(all.filter(([currency]) => currencies.includes(currency))),
    dropped: all.flatMap(([currency, { $money }]) =>
      currencies.includes(currency) ? [] : [$money],
    ),
  };
}

const Parts = z.object({
  name: z.string(),
  line1: z.string(),
  line2: z.string(),
  city: z.string(),
  region: z.string(),
  postcode: z.string(),
  country: z.string(),
  phone: z.string(),
});
/** An address without its lines, which Pakshi writes. */
export const readAddress = reader(Parts);
const readAddressLines = reader(z.object({ lines: z.array(z.string()) }));
/** An address as the post of its country writes it. */
export const readLines = (value: Json | undefined) => readAddressLines(value)?.lines ?? [];

const readKept = reader(z.object({ $json: Json }));
/** What the site's code keeps in a field of its own. */
export const readJson = (value: Json | undefined) => readKept(value)?.$json;

const readTextValue = reader(z.object({ $text: z.object({ document: Json, plain: z.string() }) }));
export const readRichText = (value: Json | undefined) => readTextValue(value)?.$text;

const readLinkValue = reader(z.object({ $link: z.object({ token: z.string(), url: z.string() }) }));
export const readPrivateLink = (value: Json | undefined) => readLinkValue(value)?.$link;

const Lines = z.array(z.object({ at: z.number(), end: z.number(), text: z.string() }));
export type Line = z.infer<typeof Lines>[number];
const readTranscriptValue = reader(z.object({ $transcript: z.object({ lines: Lines }) }));
const readLinesValue = reader(z.object({ $lines: Lines }));
/** What is said, as the Runtime has it or as somebody has just corrected it. */
export const readTranscript = (value: Json | undefined): readonly Line[] | undefined =>
  readTranscriptValue(value)?.$transcript.lines ?? readLinesValue(value)?.$lines;
export const textOfLines = (lines: readonly Line[]) => lines.map(({ text }) => text).join(" ");

export const readText = reader(z.string());
export const readNumber = reader(z.number());
export const readBoolean = reader(z.boolean());
export const readObject = reader(JsonObject);
export const readTexts = (value: Json | undefined): readonly string[] =>
  z.safeParse(z.array(z.string()), value).data ?? [];

export const selectedValues = (
  field: Extract<FieldDefinition, { kind: "select" | "reference" }>,
  values: readonly string[],
) => (field.optional && values.length === 0 ? null : values);

/** One item of a list, or one block. Pakshi gives an ID to an item that has none. */
export interface Item extends Values {
  readonly id: string;
}
const readItemList = reader(z.array(z.catchall(z.object({ id: z.string() }), Json)));
export const readItems = (value: Json | undefined): readonly Item[] => readItemList(value) ?? [];

/** Whether its value is a list, which is empty and not missing when nothing is there. */
export const holdsMany = (field: FieldDefinition) =>
  field.kind === "list" || field.kind === "blocks" || ("many" in field && field.many === true);

export const canBeEmpty = (field: FieldDefinition) =>
  holdsMany(field) || ("optional" in field && field.optional === true);

/** Whether somebody has to fill it in. A box to tick and an empty list say something already. */
export const isNeeded = (field: FieldDefinition) =>
  !("optional" in field && field.optional) &&
  !["boolean", "group", "slug", "transcript"].includes(field.kind) &&
  !holdsMany(field);

/** What a new item or block starts with. */
export const startingValues = (fields: Fields): Values =>
  Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, startOf(field)]));

/** Every day in some values, at any depth, in order. */
export function daysIn(fields: Fields, values: Values): readonly string[] {
  const days = Object.entries(fields).flatMap(([name, field]): readonly string[] => {
    const value = values[name];
    if (field.kind === "date") return readText(value) ? [readText(value) ?? ""] : [];
    if (field.kind === "group") return daysIn(field.fields, readObject(value) ?? {});
    return field.kind === "list"
      ? readItems(value).flatMap((item) => daysIn(field.fields, item))
      : [];
  });
  return [...new Set(days)].toSorted();
}

/** Whether there is an amount in it, at any depth, that this person may not see. */
export function hidesAmounts(value: Json | undefined): boolean {
  if (Array.isArray(value)) return value.some(hidesAmounts);
  const inside = readObject(value);
  if (!inside) return false;
  return "$money" in inside ? inside["$money"] === null : Object.values(inside).some(hidesAmounts);
}

/** Nothing to see: no text, an empty list or group, or a formatted text without words or parts. */
export function isBlank(value: Json | undefined): boolean {
  if (value === null || value === undefined) return true;
  if (readText(value)?.trim() === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  const text = readRichText(value);
  if (text) return !text.plain.trim() && !hasParts(text.document);
  const group = readObject(value);
  if (!group) return false;
  // What begins with a dollar says what kind of value it is.
  return Object.entries(group).every(([name, part]) => !name.startsWith("$") && isBlank(part));
}
