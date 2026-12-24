import {
  isGroup,
  readableName,
  richTextIn,
  richTextToPlain,
  type Field,
  type Fields,
  type ListItem,
  type Value,
  type Values,
} from "@repo/fields";
import type { Label } from "@repo/fields/site";
import type * as Studio from "@repo/studio-contract/site";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";

import { csvFile, type Cell } from "./csv.js";
import type { InvocationServices } from "./invocation.js";

type Work<A> = Effect.Effect<A, Error, InvocationServices>;

export interface ExportedList {
  /** The name of the file, without its ending. */
  readonly name: string;
  /** Each becomes a column. Leave out whatever staff may not see. */
  readonly fields: Fields;
  /** Reads what the list shows, with the same filters and in the same order. */
  readonly list: (page: {
    readonly limit: number;
    readonly cursor?: string;
  }) => Work<Studio.RowPage>;
  /** Names what references point at, for up to 50 IDs. Without it, the file has the IDs. */
  readonly titles?: (
    wanted: Required<Pick<Studio.TitlesQuery, "collection" | "ids">>,
  ) => Work<readonly Studio.Title[]>;
}

/**
 * Cloudflare allows a request 50 queries on its free plan and 1,000 on a paid one. A larger page
 * needs fewer of them, but all of its rows are in memory at once.
 */
const pageSize = 250;
const mostTitles = 50;

/** The dates that every row can have, unless a field of the page has the same name. */
const dates: Fields = {
  createdAt: { type: "datetime", label: { en: "Date added", fr: "Date d'ajout" } },
  updatedAt: { type: "datetime", label: { en: "Last changed", fr: "Dernière modification" } },
};

interface Column {
  readonly heading: string;
  readonly field: Field;
  readonly read: (row: Values) => Value | undefined;
}

const inLanguage = (label: Label, language: string) =>
  Predicate.isString(label) ? label : (label[language] ?? label.en);

const readLabel = (name: string, { label }: Field, language: string) =>
  label === undefined ? readableName(name) : inLanguage(label, language);

/** Gives each part of a group a column of its own. */
function columnsOf(fields: Fields, view: Studio.ExportView): Column[] {
  return Object.entries(fields).flatMap(([name, field]) => {
    const label = readLabel(name, field, view.language);
    if (field.type === "group")
      return columnsOf(field.fields, view).map(({ heading, read, ...part }) => ({
        ...part,
        heading: `${label}: ${heading}`,
        read: (row) => {
          const group = row[name];
          return isGroup(group) ? read(group) : undefined;
        },
      }));
    const unit =
      field.type === "money"
        ? ` (${field.currency})`
        : field.type === "datetime"
          ? ` (${view.timeZone})`
          : "";
    return [{ heading: label + unit, field, read: (row) => row[name] }];
  });
}

/** What the site's clock shows, in a form that spreadsheets read as a date. */
function wallTime(moment: string, timeZone: string) {
  const options = { dateStyle: "short", timeStyle: "medium", timeZone } as const;
  // Swedish writes a date the ISO way.
  return new Date(moment).toLocaleString("sv-SE", options);
}

/** How many pence are in a pound. */
function unitsIn(currency: string) {
  const { maximumFractionDigits = 2 } = new Intl.NumberFormat("en", {
    style: "currency",
    currency,
  }).resolvedOptions();
  return 10 ** maximumFractionDigits;
}

/** Turns pence into pounds, for a file or a page that holds amounts in several currencies. */
export const inMainUnit = (amount: number, currency: string) => amount / unitsIn(currency);

/** Turns pounds into pence. Null for a fraction that this currency does not have. */
export function inSmallestUnit(amount: number, currency: string) {
  const units = unitsIn(currency);
  const rounded = Math.round(amount * units);
  return rounded / units === amount ? rounded : null;
}

const idsIn = (value: Value | undefined) => [value ?? []].flat().filter(Predicate.isString);

/** Writes a list that Studio shows as a CSV file, for a module that draws its own screen. */
export const exportRows = Effect.fnUntraced(function* (
  { name, fields, list, titles: findTitles }: ExportedList,
  view: Studio.ExportView,
) {
  const titles = new Map<string, string>();
  const titleKey = (collection: string, id: string) => JSON.stringify([collection, id]);

  function write(field: Field | ListItem, value: Value | undefined): Cell {
    if (value === undefined || value === null)
      return "emptyLabel" in field && field.emptyLabel
        ? inLanguage(field.emptyLabel, view.language)
        : undefined;
    if (field.type === "reference")
      return idsIn(value)
        .map((id) => titles.get(titleKey(field.collection, id)) ?? id)
        .join(", ");
    if (field.type === "list" && Array.isArray(value))
      return value.map((item: Value) => write(field.of, item)).join(", ");
    if (field.type === "richText") return richTextToPlain(richTextIn(value));
    if (Predicate.isNumber(value))
      return field.type === "money" ? inMainUnit(value, field.currency) : value;
    if (Predicate.isBoolean(value)) return value;
    if (!Predicate.isString(value)) return JSON.stringify(value);
    if (field.type === "select" && "optionLabels" in field) {
      const label = field.optionLabels?.[value];
      return label === undefined ? value : inLanguage(label, view.language);
    }
    return field.type === "datetime" ? wallTime(value, view.timeZone) : value;
  }

  const references = Object.entries(fields).flatMap(([field, definition]) =>
    definition.type === "reference" ? [{ field, collection: definition.collection }] : [],
  );
  const learnTitles = Effect.fnUntraced(function* (rows: readonly Studio.Row[]) {
    if (!findTitles) return;
    for (const { field, collection } of references) {
      const pointed = new Set(rows.flatMap((row) => idsIn(row[field])));
      const unknown = [...pointed].filter((id) => !titles.has(titleKey(collection, id)));
      for (let start = 0; start < unknown.length; start += mostTitles) {
        const ids = unknown.slice(start, start + mostTitles);
        // One without a title is not looked up again for the next page.
        for (const id of ids) titles.set(titleKey(collection, id), id);
        for (const { id, title } of yield* findTitles({ collection, ids }))
          if (title) titles.set(titleKey(collection, id), title);
      }
    }
  });

  // A mistake in the request must be answered before the download starts.
  const first = yield* list({ limit: pageSize });
  const dated = Object.entries(dates).filter(
    ([date]) => !Object.hasOwn(fields, date) && first.items.some((row) => row[date] !== undefined),
  );
  const columns = columnsOf(
    { ...fields, ...Object.fromEntries(dated), id: { type: "text", label: "ID" } },
    view,
  );
  const start: Work<Studio.RowPage> = Effect.succeed(first);
  const pages = Stream.paginate(
    start,
    Effect.fnUntraced(function* (load) {
      const { items, nextCursor } = yield* load;
      yield* learnTitles(items);
      const rows = items.map((row) => columns.map(({ field, read }) => write(field, read(row))));
      const rest = Option.map(Option.fromNullOr(nextCursor), (cursor) =>
        list({ limit: pageSize, cursor }),
      );
      return [[rows], rest] as const;
    }),
  );
  return yield* csvFile(
    name,
    columns.map(({ heading }) => heading),
    pages,
  );
});
