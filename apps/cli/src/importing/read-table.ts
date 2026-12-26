import type { FieldDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { Target } from "./convert.ts";
import { readCsv, type CsvRow } from "./csv.ts";
import type { Mistake, NamedEntry } from "./read-folder.ts";

export class TableUnreadable extends Schema.TaggedError<
  TableUnreadable,
  { readonly brand: unique symbol }
>("@pakshi/cli/TableUnreadable")("TableUnreadable", { reason: Schema.String }) {
  override get message() {
    return this.reason;
  }
}

/** A column with a name or a number for each row, for a collection in which nothing else is unique. */
const keyColumn = "id";

/** The columns that tell one row from another, so that a second import finds it again. */
function keyOf({ collection, unique }: Target, names: readonly string[]) {
  if (names.includes(keyColumn)) return Effect.succeed([keyColumn]);
  const rule = unique.find((fields) => fields.every((field) => names.includes(field)));
  if (rule) return Effect.succeed(rule);
  return Effect.fail(
    new TableUnreadable({
      reason: `Nothing tells one row of ${collection}.csv from another, so a second import would double them. Add a column "${keyColumn}" with a number or a name for each row${unique.length ? `, or the columns ${unique.map((fields) => fields.join(" and ")).join(", or ")}` : ""}.`,
    }),
  );
}

const ticks = new Map<string, boolean>([
  ...["true", "yes", "1", "x", "vrai", "oui"].map((word) => [word, true] as const),
  ...["false", "no", "0", "faux", "non"].map((word) => [word, false] as const),
]);

/** What a file of an entry would say for this cell. One that doesn't fit stays a text, and is reported as that. */
function readCell(field: FieldDefinition, cell: string, hasDecimalComma: boolean): Json {
  const numberIn = (text: string) => {
    const digits = text.replaceAll(/\s/gu, "");
    const value = Number(hasDecimalComma ? digits.replace(",", ".") : digits);
    return digits && Number.isFinite(value) ? value : cell;
  };
  switch (field.kind) {
    case "number":
      return numberIn(cell);
    case "money":
      return numberIn(cell.replace(field.currency, ""));
    // Such as "4999 INR, 60 GBP". All of the cell has to be that, or a part of it would be lost.
    case "amount":
    case "price": {
      const written = hasDecimalComma
        ? /^(\d+(?:,\d+)?) ?([A-Z]{3})$/u
        : /^(\d+(?:\.\d+)?) ?([A-Z]{3})$/u;
      const amounts = cell.split(/[,;]\s+/u).map((one) => {
        const [, digits, currency] = written.exec(one.trim()) ?? [];
        return digits === undefined || currency === undefined
          ? undefined
          : ([currency, numberIn(digits)] as const);
      });
      const known = amounts.filter((amount) => amount !== undefined);
      const currencies = new Set(known.map(([currency]) => currency));
      return known.length === amounts.length && currencies.size === known.length
        ? Object.fromEntries(known)
        : cell;
    }
    case "boolean":
      return ticks.get(cell.toLowerCase()) ?? cell;
    // Spreadsheets drop the first zero, and some add seconds.
    case "time":
      return cell.replace(/^(\d{1,2}:\d{2})(?::00)?$/u, (_, time: string) => time.padStart(5, "0"));
    case "image":
    case "file":
      return { file: cell };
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
export const readTable = Effect.fnUntraced(function* (folder: string, target: Target) {
  const { collection, fields } = target;
  const file = `${collection}.csv`;
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString((yield* Path.Path).join(folder, file)).pipe(
    Effect.mapError(
      () =>
        new TableUnreadable({
          reason: `${folder} has no ${file}. Save the spreadsheet as CSV under this name, with the names of the fields in its first line.`,
        }),
    ),
  );
  const { rows, hasDecimalComma } = readCsv(text);
  const [heading, ...others] = rows;
  const names = heading?.cells ?? [];
  const key = yield* keyOf(target, names);

  const mistakes: Mistake[] = names.flatMap((name, place) => {
    if (names.indexOf(name) !== place) return [{ file, text: `has two columns called "${name}".` }];
    if (name === keyColumn || Object.hasOwn(fields, name)) return [];
    const known = Object.keys(fields).join(", ");
    return [{ file, text: `has a column "${name}", which isn't a field. There are ${known}.` }];
  });

  const lines = new Map<string, number>();
  const entries = others.flatMap(({ line, cells }: CsvRow): NamedEntry[] => {
    const place = `${file} line ${line}`;
    const cellOf = (name: string) => cells[names.indexOf(name)] ?? "";
    const name = key.map(cellOf).join(" ").trim();
    const before = lines.get(name);
    lines.set(name, line);
    if (!name) mistakes.push({ file: place, text: `needs a value for ${key.join(" and ")}.` });
    else if (before !== undefined)
      mistakes.push({
        file: place,
        text: `has the same ${key.join(" and ")} as line ${before}: "${name}".`,
      });
    if (!name || before !== undefined) return [];
    const values = names.flatMap((column): [string, Json][] => {
      const field = Object.hasOwn(fields, column) ? fields[column] : undefined;
      if (!field) return [];
      const cell = cellOf(column);
      if (cell) return [[column, readCell(field, cell, hasDecimalComma)]];
      // Without a value, a required field is reported or gets its default.
      return "optional" in field && field.optional ? [[column, null]] : [];
    });
    return [{ name, file: place, entry: { fields: Object.fromEntries(values) } }];
  });
  return { entries, mistakes };
});
