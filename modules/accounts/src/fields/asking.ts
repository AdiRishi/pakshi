import { labelOf, isOptional } from "@repo/definition";
import { editableAmount, editableNumber } from "@repo/definition/numbers";
import { type Reader, write } from "@repo/definition/texts";
import { clockTimeOf } from "@repo/definition/time";
import type { Json } from "@repo/definition/wire";
import { fromText, keyOf, storedOr, sayTo, type Reason, type Stored } from "@repo/fields";
import { html, type formParts, type Part } from "@repo/pages";
import * as Predicate from "effect/Predicate";

import { forVisitors } from "../texts/index.ts";
import type { AccountField, AccountFields } from "./kinds.ts";
import type { Faults } from "./values.ts";

/** A visitor could send megabytes into a field without a length of its own. */
const longestText = 5000;

/** The name of an input, which can't meet one of Pakshi's own. */
const inputName = (name: string) => `field.${name}`;

/** What a visitor typed or chose, as a form sends it. */
type Written = readonly string[];

/** How the page writes, which is also how somebody reads and changes what stands in it. */
interface PageFormat {
  readonly timeZone: string;
  readonly locale: string;
}

/** Writes a stored value into its input. */
function writeStored(field: AccountField, value: Json, { timeZone, locale }: PageFormat): Written {
  if (value === null) return [];
  switch (field.kind) {
    case "money":
      return [editableAmount(Number(value), field.currency, locale)];
    case "number":
      return [editableNumber(Number(value), locale)];
    case "datetime":
      return [clockTimeOf(Number(value), timeZone)];
    case "boolean":
      return value === 1 ? ["true"] : [];
    default:
      return (Array.isArray(value) ? value : [value]).flatMap((one) =>
        Predicate.isString(one) ? [one] : [],
      );
  }
}

/** Turns what a visitor wrote into a value of the wire, so that one place checks them all. */
function toWire(field: AccountField, written: Written, { timeZone, locale }: PageFormat): Json {
  const [first = ""] = written;
  switch (field.kind) {
    case "boolean":
      return first === "true";
    case "number":
    case "money":
    case "datetime":
      return fromText(field, first, { source: "localized", locale, timeZone });
    case "select":
      return field.many ? written : first || null;
    default:
      return first.trim() || null;
  }
}

/**
 * Reads the answers to these fields. What somebody left as it was is left out, because an input can
 * show less than what is stored, such as a time without its seconds. So is a file that nobody chose.
 */
export function readAnswers(
  fields: AccountFields,
  form: FormData,
  { stored, ...page }: PageFormat & { readonly stored: Stored },
) {
  const uploads: File[] = [];
  const values = Object.entries(fields).flatMap(([name, field]): [string, Json][] => {
    const parts = form.getAll(inputName(name));
    if (field.kind !== "image" && field.kind !== "file") {
      const written = parts.filter(Predicate.isString);
      const before = stored[keyOf(name, field)] ?? null;
      const isUntouched =
        before !== null && writeStored(field, before, page).join("\n") === written.join("\n");
      return isUntouched ? [] : [[name, toWire(field, written, page)]];
    }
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

interface Asking {
  readonly parts: ReturnType<typeof formParts>;
  readonly language: Reader;
  readonly timeZone: string;
  readonly stored: Stored;
  /** What came with the last try, which is shown again so that nobody types it twice. */
  readonly form: FormData | null;
  readonly faults: Faults;
}

const hasFile = forVisitors.said("file.replace");

/** What an input says about a wrong answer. */
export const errorOf = (reason: Reason | undefined, language: Reader) =>
  reason && write(sayTo(reason), language);

export const withSavedOptions = (options: readonly string[], saved: readonly string[]) => [
  ...new Set([...options, ...saved]),
];

/** The inputs for these fields. */
export function askFor(fields: AccountFields, asking: Asking): readonly Part[] {
  const { parts, language, timeZone, stored, form, faults } = asking;
  return Object.entries(fields).map(([name, field]) => {
    const value = storedOr(name, field, stored);
    const saved = writeStored(field, value, { timeZone, locale: language.locale });
    const written = form ? form.getAll(inputName(name)).filter(Predicate.isString) : saved;
    const [first = ""] = written;
    const about = {
      name: inputName(name),
      label: labelOf(name, field),
      help: field.help,
      error: errorOf(faults.get(name), language),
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
      case "time":
        return parts.input({ ...about, value: first, attributes: { type: "time" } });
      case "datetime":
        return parts.input({ ...about, value: first, attributes: { type: "datetime-local" } });
      case "boolean":
        return parts.checkbox({ ...about, checked: first === "true" });
      case "select": {
        const options = withSavedOptions(field.options, saved);
        return field.many
          ? parts.checkboxes({ ...about, chosen: written, options })
          : parts.select({
              ...about,
              value: first,
              options: options.map((option) => ({ value: option, label: option })),
            });
      }
      case "image":
      case "file":
        return parts.input({
          ...about,
          help: value === null ? about.help : write(hasFile, language),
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
