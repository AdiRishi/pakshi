import { isDay, isTimeOfDay } from "../values/time-of-day.ts";
import { fitsFormat } from "../values/written.ts";
import type { Json } from "../wire/wire.ts";
import type { FieldDefinition } from "./fields-schema.ts";

/*
 * The rules that need nothing but the value. The Runtime checks with them what it saves, and a site
 * what a page sends, so that the two never disagree.
 */

type Only<Kind extends FieldDefinition["kind"]> = Extract<FieldDefinition, { kind: Kind }>;

/** Nobody has written anything. Spaces are nothing. */
export const isBlankText = (text: string) => !text.trim();

/** Like a submitted selection, a default counts each choice once. */
export function defaultSelection({ many, default: value }: Only<"select">) {
  if (many) return typeof value === "string" ? undefined : [...new Set(value)];
  return typeof value === "string" ? value : undefined;
}

export type WrongText =
  | { readonly is: "too long"; readonly most: number; readonly has: number }
  | { readonly is: "badly written"; readonly format: "email" | "phone" | "url" };
export function wrongInText({ maxLength = Infinity, format }: Only<"text">, text: string) {
  const wrong: WrongText[] = [];
  if (text.length > maxLength) wrong.push({ is: "too long", most: maxLength, has: text.length });
  if (format && text && !fitsFormat[format](text)) wrong.push({ is: "badly written", format });
  return wrong;
}

/** The range of fraction digits that Number.toFixed accepts. */
export const decimalPlaces = { minimum: 0, maximum: 100 };

export type WrongNumber =
  | { readonly is: "too precise"; readonly decimals: number }
  | { readonly is: "too small"; readonly least: number }
  | { readonly is: "too large"; readonly most: number };
export function wrongInNumber(
  { min = -Infinity, max = Infinity, decimals = 0 }: Only<"number">,
  number: number,
) {
  const wrong: WrongNumber[] = [];
  if (Number(number.toFixed(decimals)) !== number) wrong.push({ is: "too precise", decimals });
  if (number < min) wrong.push({ is: "too small", least: min });
  if (number > max) wrong.push({ is: "too large", most: max });
  return wrong;
}

/** Whether an amount can have so many of the smallest unit, such as pence. */
export const isMinorUnits = (value: Json | undefined): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

/**
 * Reads a value of a kind that is a text, a number or a yes, as it is kept. `undefined` means that it is
 * of another kind.
 */
export function readPlain(
  field: FieldDefinition,
  value: Json,
): string | number | boolean | undefined {
  switch (field.kind) {
    case "number":
      return Number.isFinite(value) ? Number(value) : undefined;
    case "boolean":
      return value === true || value === false ? value : undefined;
    case "date":
      return typeof value === "string" && isDay(value) ? value : undefined;
    case "time":
      return typeof value === "string" && isTimeOfDay(value) ? value : undefined;
    case "text":
      if (typeof value !== "string") return undefined;
      // Ann@x.org and ann@x.org reach one person, and `unique` compares letter by letter.
      return field.format === "email" ? value.toLowerCase() : value;
    case "slug":
    case "select":
    case "reference":
    case "account":
    case "privateLink":
    case "link":
      return typeof value === "string" ? value : undefined;
    default:
      return undefined;
  }
}

const megabyte = 1024 * 1024;
/** The most that a file can have if its field says nothing. Cloudflare Images reads no larger picture. */
export const usualMostMb = 20;

/** The browser says what a file is, and anybody can write anything there. */
function cleanType(type: string) {
  const [plain = ""] = type.toLowerCase().split(";");
  return /^[a-z]+\/[a-z0-9.+-]+$/u.test(plain) ? plain : "application/octet-stream";
}

export type WrongFile =
  | { readonly is: "empty" }
  | { readonly is: "too large" }
  | { readonly is: "another type"; readonly type: string };
/** Reads the type of a file, or says why its field doesn't take it. */
export function readFileType(
  { size, type }: { readonly size: number; readonly type: string },
  { types }: { readonly types?: readonly string[] },
  mostMb: number,
): { readonly type: string } | { readonly wrong: WrongFile } {
  if (size <= 0) return { wrong: { is: "empty" } };
  if (size > mostMb * megabyte) return { wrong: { is: "too large" } };
  const claimed = cleanType(type);
  if (types && !types.includes(claimed)) return { wrong: { is: "another type", type: claimed } };
  return { type: claimed };
}
