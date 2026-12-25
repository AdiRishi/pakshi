import type { CollectionDefinition, FieldDefinition, Fields } from "@repo/definition";

import { identifier, literal } from "./text.ts";

/*
 * How a site's collections are kept.
 *
 * Each collection has a table: `records_bookings` for records and forms, and `content_articles` for
 * what is published of content and singles. The kind is in the name, so that a collection which
 * changes from one to the other finds its old entries again when it changes back.
 *
 * A value that people can filter by has a column. Everything else is in one JSON column, `more`,
 * because D1 allows 100 columns, and nobody filters by a picture or a page's sections.
 *
 * A column is named after the field and what it holds, such as `price:money:gbp`. Two releases can
 * run at once, and a field that changes its type gets another column instead of a value that one of
 * them can't read. Nothing is ever converted or overwritten, so going back finds everything as it
 * was. In `more` the keys are the same, also inside lists.
 *
 * Old columns add up while somebody develops. Once a table is full, new fields go into `more`, where
 * they work the same and are a little slower. `pakshi_columns` remembers which ones have a column.
 *
 * Published content has one row for each language, with the values that all languages share repeated
 * in each. A page then reads one row, and an index can start with the language and hold the section
 * and the date. Drafts, versions and scheduling are in tables of their own, for all collections.
 */

/** D1 allows 100 in a table and in an answer. The rest is for what a query adds. */
export const maxColumns = 90;

/** SQLite doesn't tell `courseId` from `courseid`, so capitals are written as `_`. */
const inSql = (name: string) =>
  name.replaceAll("_", "__").replaceAll(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`);

export const isContent = ({ made }: Pick<CollectionDefinition, "made">) =>
  made === "content" || made === "single";

export const tableOf = (name: string, definition: Pick<CollectionDefinition, "made">) =>
  `${isContent(definition) ? "content" : "records"}_${inSql(name)}`;

function contentsOf(field: FieldDefinition) {
  switch (field.kind) {
    case "text":
      return "text";
    // An option is a text, so a text field can become a choice and keep its values.
    case "select":
      return field.many ? "choices" : "text";
    case "money":
      return `money:${field.currency.toLowerCase()}`;
    case "reference":
      return `${field.many ? "references" : "reference"}:${field.to}`;
    default:
      return field.kind;
  }
}

/** What a value is kept under, in a column or in `more`. */
export const keyOf = (name: string, field: FieldDefinition) =>
  `${inSql(name)}:${contentsOf(field)}`;

/** The type of the column, or `null` for a value that nobody filters by. */
export function columnTypeOf(field: FieldDefinition) {
  switch (field.kind) {
    case "text":
    case "slug":
    case "select":
    case "date":
    case "reference":
    case "privateLink":
      return "TEXT";
    case "number":
      return "REAL";
    case "money":
    case "boolean":
    case "datetime":
      return "INTEGER";
    default:
      return null;
  }
}

/** Whether it holds a list of IDs or options, which is kept as JSON. */
export const holdsMany = (field: FieldDefinition) =>
  (field.kind === "select" || field.kind === "reference") && field.many === true;

/** What visitors answered to the questions of staff, each beside the question as it was asked. */
export const answersField: FieldDefinition = {
  kind: "list",
  optional: true,
  label: "Answers",
  fields: {
    question: { kind: "text" },
    answer: { kind: "text", optional: true },
  },
};

/** The fields of a collection, with the one that Pakshi adds for the questions of staff. */
export const fieldsOf = ({ fields, staffQuestions }: CollectionDefinition): Fields =>
  staffQuestions ? { ...fields, answers: answersField } : fields;

export interface StoredField {
  readonly name: string;
  readonly field: FieldDefinition;
  readonly key: string;
  /** "nowhere" is for a definition that is still being checked against the database. */
  readonly place: "column" | "more" | "nowhere";
}

/** One collection of a release, with the place of each value in the database. */
export interface Collection {
  readonly name: string;
  readonly definition: CollectionDefinition;
  readonly table: string;
  /** What a read selects from, as SQL. It is the table, unless somebody looks at drafts. */
  readonly source: string;
  /** `source` has all drafts instead of what is published. */
  readonly isDrafts?: true;
  /** `source` has a draft in it that nobody else sees. */
  readonly isPreview?: true;
  readonly fields: ReadonlyMap<string, StoredField>;
  /** The columns of what Pakshi keeps for every entry or record, by their public names. */
  readonly system: ReadonlyMap<string, string>;
}

const systemColumns = {
  records: {
    id: "id",
    version: "version",
    createdAt: "created_at",
    updatedAt: "updated_at",
    accountId: "account_id",
    paymentId: "payment_id",
  },
  content: { id: "id", publishedAt: "published_at" },
} as const;

export function openCollection(
  name: string,
  definition: CollectionDefinition,
  placeOf: (table: string, key: string) => StoredField["place"],
): Collection {
  const table = tableOf(name, definition);
  const fields = Object.entries(fieldsOf(definition)).map(([field, value]) => {
    const key = keyOf(field, value);
    const place = columnTypeOf(value) === null ? "more" : placeOf(table, key);
    return [field, { name: field, field: value, key, place }] as const;
  });
  return {
    name,
    definition,
    table,
    source: identifier(table),
    fields: new Map(fields),
    system: new Map(Object.entries(systemColumns[isContent(definition) ? "content" : "records"])),
  };
}

/** An extension's collection is called `<extension>/<name>`, and its own handlers hear about it. */
export function ownerOf({ name }: Collection) {
  const [first = "", second] = name.split("/");
  return second === undefined
    ? { extension: null, name: first }
    : { extension: first, name: second };
}

/** The columns that every table of its kind has. */
export const tableColumns = (definition: Pick<CollectionDefinition, "made">) =>
  isContent(definition)
    ? [
        "id TEXT NOT NULL",
        "language TEXT NOT NULL",
        "published_at INTEGER NOT NULL",
        // What staff wrote for search engines and social media.
        "seo TEXT NOT NULL DEFAULT '{}'",
        "more TEXT NOT NULL DEFAULT '{}'",
      ]
    : [
        "id TEXT PRIMARY KEY",
        "version TEXT NOT NULL",
        "created_at INTEGER NOT NULL",
        "updated_at INTEGER NOT NULL",
        "account_id TEXT",
        "payment_id TEXT",
        // Somebody is paying for it. Until this time it takes its place, and only `left` sees it.
        "held_until INTEGER",
        "held_by TEXT",
        // Staff can still see it for 30 days.
        "deleted_at INTEGER",
        // A colleague has dealt with what somebody sent. Only forms use these two.
        "handled_at INTEGER",
        "handled_by TEXT",
        "more TEXT NOT NULL DEFAULT '{}'",
      ];

const pathOf = (key: string) => literal(`$."${key}"`);

/** The value as it is stored, as a number, a text or JSON. */
export function storedValue({ key, place, field }: StoredField, alias: string) {
  if (place === "column") return `${alias}.${identifier(key)}`;
  if (place === "nowhere") return "NULL";
  const isJson = holdsMany(field) || columnTypeOf(field) === null;
  return `(${alias}.more ${isJson ? "->" : "->>"} ${pathOf(key)})`;
}

/** What follows SET to change one value with SQL. Lists are given as JSON text. */
export function assignment({ key, place, field }: StoredField, value: string) {
  if (place === "column") return `${identifier(key)} = ${value}`;
  return `more = json_set(more, ${pathOf(key)}, ${holdsMany(field) ? `json(${value})` : value})`;
}
