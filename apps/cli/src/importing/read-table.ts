import type { FieldDefinition } from "@repo/definition";
import { hasExtraCells, readCsv, type CsvRow } from "@repo/definition/csv";
import {
  type AmountReading,
  type DecimalReading,
  decimalsOf,
  decimalText,
  numberIn,
  spreadsheetNumbers,
} from "@repo/definition/numbers";
import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { Target } from "./convert.ts";
import { entryIdOf, isPrivateName } from "./entry-id.ts";
import { formatAdvice, wrongFormat } from "./numbers.ts";
import type { Mistake, NamedEntry } from "./read-folder.ts";
import { readText } from "./read-text.ts";

export class TableUnreadable extends Schema.TaggedError<
  TableUnreadable,
  { readonly brand: unique symbol }
>("@pakshi/cli/TableUnreadable")("TableUnreadable", { reason: Schema.String }) {
  override get message() {
    return this.reason;
  }
}

export const extraCellsMessage =
  "has more cells than the header. Put quotes around values that contain the column separator.";

/** A column with a name or a number for each row, for a collection in which nothing else is unique. */
const keyColumn = "id";

/** The column with the email address of whom each record belongs to. */
const ownerColumn = "account";

/** The columns that tell one row from another, so that a second import finds it again. */
function keyOf({ collection, unique }: Target, names: readonly string[]) {
  if (names.includes(keyColumn)) return Effect.succeed([keyColumn]);
  const rules = unique.map((fields) =>
    fields.map((field) => (field === "accountId" ? ownerColumn : field)),
  );
  const rule = rules.find((columns) => columns.every((column) => names.includes(column)));
  if (rule) return Effect.succeed(rule);
  return Effect.fail(
    new TableUnreadable({
      reason: `Nothing tells one row of ${collection}.csv from another, so a second import would double them. Add a column "${keyColumn}" with a number or a name for each row${rules.length ? `, or the columns ${rules.map((columns) => columns.join(" and ")).join(", or ")}` : ""}. The first line has ${names.join(", ") || "nothing"}.`,
    }),
  );
}

const cleanAddress = (text: string) => text.trim().toLowerCase();

const ticks = new Map<string, boolean>([
  ...["true", "yes", "1", "x", "vrai", "oui"].map((word) => [word, true] as const),
  ...["false", "no", "0", "faux", "non"].map((word) => [word, false] as const),
]);

/** As a file of an entry would have it. Only an amount that no number of JSON can say is a text. */
const plainAmount = (units: number, currency: string) => {
  const digits = decimalText(units, decimalsOf(currency));
  return numberIn(digits) ?? digits;
};

interface Reading {
  readonly numbers: ReturnType<typeof spreadsheetNumbers>;
  readonly place: { readonly line: number; readonly column: string };
  /** For a number that the format of the file leaves open. */
  readonly report: (read: AmountReading | DecimalReading) => void;
}

/** What a file of an entry would say for this cell. One that doesn't fit stays a text, and is reported as that. */
function readCell(field: FieldDefinition, cell: string, { numbers, place, report }: Reading): Json {
  switch (field.kind) {
    case "number": {
      const read = numbers.decimal(cell, field.decimals ?? 0, place);
      if (read.state === "valid") return read.value;
      report(read);
      // With too many decimals it stays a number, and the site says how many there can be.
      const isTooPrecise = read.state === "invalid" && read.why === "precision";
      return (isTooPrecise ? numberIn(read.digits ?? "") : undefined) ?? cell;
    }
    case "money": {
      const read = numbers.amount(cell, field.currency, place);
      if (read.state === "valid") return plainAmount(read.units, field.currency);
      report(read);
      return cell;
    }
    // Such as "4999 INR, 60 GBP". All of the cell has to be that, or a part of it would be lost.
    case "amount":
    case "price": {
      const amounts = new Map<string, number | string>();
      const parts = cell.split(/(?<=[A-Z]{3})\s*[,;]\s*/u);
      for (const part of parts) {
        const [, text = "", currency = ""] = /^(.+?)\s*([A-Z]{3})$/u.exec(part) ?? [];
        if (!currency) continue;
        const read = numbers.amount(text, currency, place);
        if (read.state === "valid") amounts.set(currency, plainAmount(read.units, currency));
        else report(read);
      }
      return amounts.size === parts.length ? Object.fromEntries(amounts) : cell;
    }
    case "boolean":
      return ticks.get(cell.toLowerCase()) ?? cell;
    // Spreadsheets drop the first zero, and some add seconds.
    case "time":
      return cell.replace(/^(\d{1,2}:\d{2})(?::00)?$/u, (_, time: string) => time.padStart(5, "0"));
    case "image":
    case "file":
      return { file: cell };
    case "account":
      return cleanAddress(cell);
    case "select":
    case "reference":
      return field.many
        ? cell
            .split(",")
            .map((one) => one.trim())
            .filter(Boolean)
        : cell;
    default:
      return cell;
  }
}

/** The records of `<collection>.csv` in the folder, one for each row, and what is wrong in it. */
export const readTable = Effect.fnUntraced(function* (
  folder: string,
  target: Target,
  /** Whose format the numbers have, if somebody has said it. */
  numberLocale?: string,
) {
  const { collection, fields, owner } = target;
  const file = `${collection}.csv`;
  const text = yield* readText((yield* Path.Path).join(folder, file)).pipe(
    Effect.mapError(
      (error) =>
        new TableUnreadable({
          reason:
            error._tag === "NotUtf8"
              ? `${file} ${error.message}`
              : `${folder} has no ${file}. Save the spreadsheet as CSV under this name, with the names of the fields in its first line.`,
        }),
    ),
  );
  const [heading, ...others] = readCsv(text);
  const numbers = spreadsheetNumbers(numberLocale);
  const names = heading?.cells ?? [];
  const key = yield* keyOf(target, names);

  const mistakes: Mistake[] = names.flatMap((name, place) => {
    if (names.indexOf(name) !== place) return [{ file, text: `has two columns called "${name}".` }];
    if (name === keyColumn || Object.hasOwn(fields, name)) return [];
    if (name === ownerColumn && owner !== null) return [];
    const known = [...(owner === null ? [] : [ownerColumn]), ...Object.keys(fields)].join(", ");
    return [{ file, text: `has a column "${name}", which isn't a field. There are ${known}.` }];
  });

  /** One person can be written in small and in large letters. */
  const isAddress = (column: string) => {
    const field = Object.hasOwn(fields, column) ? fields[column] : undefined;
    return column === ownerColumn && owner !== null
      ? true
      : field?.kind === "account" || (field?.kind === "text" && field.format === "email");
  };

  let hasUnclear = false;
  const previous = key.length > 1 ? new Set(target.entries.map(({ id }) => id)) : null;
  const lines = new Map<string, number>();
  const emailColumns = key.filter(isAddress);
  const entries = others.flatMap(({ line, cells }: CsvRow): NamedEntry[] => {
    const place = `${file} line ${line}`;
    if (hasExtraCells(cells, names.length)) {
      mistakes.push({ file: place, text: extraCellsMessage });
      return [];
    }
    const cellOf = (name: string) => cells[names.indexOf(name)] ?? "";
    const parts = key.map(
      (column) =>
        [
          column,
          emailColumns.includes(column) ? cleanAddress(cellOf(column)) : cellOf(column),
        ] as const,
    );
    const joined = parts
      .map(([, value]) => value)
      .join(" ")
      .trim();
    if (!joined) {
      mistakes.push({ file: place, text: `needs a value for ${key.join(" and ")}.` });
      return [];
    }
    const name = key.length === 1 ? joined : parts;
    // An earlier import lost the boundaries between cells. The saved ID alone can't identify its row.
    if (
      previous?.has(entryIdOf(target.key, collection, joined)) &&
      !previous.has(entryIdOf(target.key, collection, name))
    ) {
      const lowercase = emailColumns.length
        ? ` Lowercase the email addresses in ${emailColumns.join(" and ")} first.`
        : "";
      mistakes.push({
        file: place,
        text: `An earlier ID matches ${key.join(" and ")} joined in that order. Check the original import. Move all matching rows to a file in a separate folder with an "id" column. Reuse the old ID only for the original row.${lowercase} Join its original values in the listed order with one space between cells. Give each other matching row a new, distinct ID. Leave only unaffected rows in the file without an "id" column.`,
      });
      return [];
    }
    const privateKey = emailColumns.length > 0 || isPrivateName(joined);
    const identity = JSON.stringify(name);
    const before = lines.get(identity);
    if (before !== undefined) {
      const detail = privateKey || key.length > 1 ? "" : `: "${joined}"`;
      const hint = key.every(cellOf)
        ? ""
        : ` To tell rows with an empty cell apart, add a column "${keyColumn}".`;
      mistakes.push({
        file: place,
        text: `has the same ${key.join(" and ")} as line ${before}${detail}.${hint}`,
      });
      return [];
    }
    lines.set(identity, line);
    const unclear: Mistake[] = [];
    const values = names.flatMap((column): [string, Json][] => {
      const field = Object.hasOwn(fields, column) ? fields[column] : undefined;
      if (!field) return [];
      const cell = cellOf(column);
      if (cell) {
        const report: Reading["report"] = (read) => {
          const why = wrongFormat(read, numberLocale);
          if (why) unclear.push({ file: place, text: `${column} "${cell}" ${why}` });
        };
        return [[column, readCell(field, cell, { numbers, place: { line, column }, report })]];
      }
      // Without a value, a required field is reported or gets its default.
      return "optional" in field && field.optional ? [[column, null]] : [];
    });
    if (unclear.length) {
      mistakes.push(...unclear);
      hasUnclear = true;
      return [];
    }
    const account = cleanAddress(cellOf(ownerColumn)) || null;
    return [
      {
        name,
        ...(privateKey && { shownAs: place }),
        file: place,
        entry: { fields: Object.fromEntries(values) },
        ...(owner !== null && names.includes(ownerColumn) && { account }),
      },
    ];
  });
  if (hasUnclear && numberLocale === undefined) mistakes.push(formatAdvice(file));
  return { entries, mistakes, numbers: numbers.samples() };
});
