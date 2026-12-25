import { decimalsOf, wireDate, wireMoney, type Json } from "@repo/definition";
import { html, type formParts, type Part, type TextLanguage } from "@repo/pages";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { wordsFor } from "./faults.ts";
import { isOptional, type AccountField, type AccountFields } from "./kinds.ts";
import { valueOf, type Faults, type Stored } from "./values.ts";

/** A visitor could send megabytes into a field without a length of its own. */
const longestText = 5000;

/** The name of an input, which can't meet one of Pakshi's own. */
const inputName = (name: string) => `field.${name}`;

/** What a visitor typed or chose, as a form sends it. */
type Written = readonly string[];

const inZone = (time: number, timeZone: string) =>
  DateTime.makeZoned(time, { timeZone }).pipe(
    Option.match({
      onNone: () => "",
      // "2027-02-14T09:30", which is what the input takes.
      onSome: (zoned) => DateTime.formatIsoOffset(zoned).slice(0, 16),
    }),
  );
const fromZone = (written: string, timeZone: string): Json =>
  DateTime.makeZoned(written, { timeZone, adjustForTimeZone: true }).pipe(
    Option.match({ onNone: () => written, onSome: (zoned) => wireDate(DateTime.toDate(zoned)) }),
  );

/** Writes a stored value into its input. */
function writeStored(field: AccountField, value: Json, timeZone: string): Written {
  if (value === null) return [];
  switch (field.kind) {
    case "money": {
      const decimals = decimalsOf(field.currency);
      return [(Number(value) / 10 ** decimals).toFixed(decimals)];
    }
    case "datetime":
      return [inZone(Number(value), timeZone)];
    case "boolean":
      return value === true ? ["true"] : [];
    default:
      return (Array.isArray(value) ? value : [value]).flatMap((one) =>
        Predicate.isString(one) || Predicate.isNumber(one) ? [String(one)] : [],
      );
  }
}

/** Reads a number that somebody wrote with a point or, as in French, with a comma. */
const readNumber = (written: string) => {
  const number = Number(written.replaceAll(/\s/gu, "").replace(",", "."));
  return Number.isFinite(number) ? number : undefined;
};

/** Turns what a visitor wrote into a value of the wire, so that one place checks them all. */
function toWire(field: AccountField, written: Written, timeZone: string): Json {
  const [first = ""] = written;
  switch (field.kind) {
    case "boolean":
      return first === "true";
    case "number":
      return first.trim() ? (readNumber(first) ?? first) : null;
    case "money": {
      if (!first.trim()) return null;
      const amount = (readNumber(first) ?? -1) * 10 ** decimalsOf(field.currency);
      const minor = Math.round(amount);
      // Somebody who writes 12.345 means something else than 12.35.
      return Math.abs(minor - amount) < 1e-6 ? wireMoney(minor, field.currency) : first;
    }
    case "datetime":
      return first ? fromZone(first, timeZone) : null;
    case "select":
      return field.many ? written : first || null;
    default:
      return first.trim() || null;
  }
}

/** Reads the answers to these fields. A file that nobody chose is left out, so the old one stays. */
export function readAnswers(fields: AccountFields, form: FormData, timeZone: string) {
  const uploads: File[] = [];
  const values = Object.entries(fields).flatMap(([name, field]): [string, Json][] => {
    const parts = form.getAll(inputName(name));
    if (field.kind !== "image" && field.kind !== "file")
      return [[name, toWire(field, parts.filter(Predicate.isString), timeZone)]];
    const [file] = parts;
    if (!(file instanceof File) || !file.size) return [];
    return [[name, { $file: uploads.push(file) - 1 }]];
  });
  return { values: Object.fromEntries(values), uploads };
}

/** The same fields, with a limit for every text. */
export const withLimits = (fields: AccountFields): AccountFields =>
  Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [
      name,
      field.kind === "text" ? { ...field, maxLength: field.maxLength ?? longestText } : field,
    ]),
  );

export const hasFiles = (fields: AccountFields) =>
  Object.values(fields).some(({ kind }) => kind === "image" || kind === "file");

/** "favouriteTea" is "Favourite tea" if the site gives no label. */
const labelOf = (name: string, { label }: AccountField) => {
  if (label !== undefined) return label;
  const words = name
    .replaceAll(/([a-z\d])([A-Z])/gu, "$1 $2")
    .replaceAll("_", " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

interface Asking {
  readonly parts: ReturnType<typeof formParts>;
  readonly language: TextLanguage;
  readonly timeZone: string;
  readonly stored: Stored;
  /** What came with the last try, which is shown again so that nobody types it twice. */
  readonly form: FormData | null;
  readonly faults: Faults;
}

const hasFile = {
  en: "You have added one. Choose another to replace it.",
  fr: "Vous en avez ajouté un. Choisissez-en un autre pour le remplacer.",
};

/** The inputs for these fields. */
export function askFor(fields: AccountFields, asking: Asking): readonly Part[] {
  const { parts, language, timeZone, stored, form, faults } = asking;
  return Object.entries(fields).map(([name, field]) => {
    const value = valueOf(field, stored[name]);
    const written = form
      ? form.getAll(inputName(name)).filter(Predicate.isString)
      : writeStored(field, value, timeZone);
    const [first = ""] = written;
    const fault = faults.get(name);
    const about = {
      name: inputName(name),
      label: labelOf(name, field),
      help: field.help,
      error: fault && wordsFor(fault, language),
      optional: isOptional(field),
    };
    switch (field.kind) {
      case "text": {
        const { maxLength = longestText, format, multiline } = field;
        if (multiline) return parts.textArea({ ...about, value: first, maxLength });
        const type = format === "phone" ? "tel" : (format ?? "text");
        const autocomplete = { email: "email", url: "url", phone: "tel" };
        return parts.input({
          ...about,
          value: first,
          attributes: { type, maxlength: maxLength, autocomplete: format && autocomplete[format] },
        });
      }
      case "number":
      case "money":
        return parts.input({
          ...about,
          ...(field.kind === "money" && { label: `${about.label} (${field.currency})` }),
          value: first,
          // A phone shows digits for it, and unlike a number input it takes a comma everywhere.
          attributes: { inputmode: "decimal" },
        });
      case "date":
        return parts.input({ ...about, value: first, attributes: { type: "date" } });
      case "datetime":
        return parts.input({ ...about, value: first, attributes: { type: "datetime-local" } });
      case "boolean":
        return parts.checkbox({ ...about, checked: first === "true" });
      case "select":
        return field.many
          ? parts.checkboxes({ ...about, chosen: written, options: field.options })
          : parts.select({ ...about, value: first, options: field.options });
      case "image":
      case "file":
        return parts.input({
          ...about,
          help: value === null ? about.help : hasFile[language],
          attributes: {
            type: "file",
            required: value === null && !isOptional(field),
            accept: field.kind === "image" ? "image/*" : field.types?.join(","),
          },
        });
      // Visitors never choose one of these, and `checkFields` makes sure of it.
      case "reference":
        return html``;
    }
  });
}
