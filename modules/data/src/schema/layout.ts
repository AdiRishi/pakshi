import {
  type CollectionDefinition,
  type FieldDefinition,
  type Fields,
  nameInSql,
  sentByVisitors,
} from "@repo/definition";
import { holdsMoney, holdsMany, keyOf, nameFromSql, storageKind } from "@repo/fields";

import { identifier, literal } from "./text.ts";

/*
 * How a site's collections are kept.
 *
 * Each collection has a table: `records_bookings` for records and forms, and `content_articles` for
 * what is published of content and singles. The kind is in the name, so that a collection which
 * changes from one to the other finds its old entries again when it changes back.
 *
 * A value that people can filter by has a column. Everything else is in one JSON column, `more`,
 * because SQLite in an object allows 100 columns, and nobody filters by a picture or a page's sections.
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

/** SQLite in an object allows 100 in a table and in an answer. The rest is for what a query adds. */
export const maxColumns = 90;

export const isContent = (definition: Pick<CollectionDefinition, "made">) =>
  storageKind(definition) === "content";

export const tableOf = (name: string, definition: Pick<CollectionDefinition, "made">) =>
  `${storageKind(definition)}_${nameInSql(name)}`;

/** The way back, also for a collection that no release has any more. */
export function collectionOf(table: string) {
  const [kind = ""] = table.split("_", 1);
  return {
    name: nameFromSql(table.slice(kind.length + 1)),
    isContent: kind === "content",
    isApproved: kind === "approved",
  };
}

/** The type of the column, or `null` for a value that nobody filters by. */
export function columnTypeOf(field: FieldDefinition) {
  switch (field.kind) {
    case "text":
    case "slug":
    case "select":
    case "date":
    case "time":
    case "reference":
    case "account":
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
  readonly mainLanguage: string;
  readonly name: string;
  readonly definition: CollectionDefinition;
  readonly table: string;
  /** What a read selects from, as SQL. It is the table, unless somebody looks at drafts. */
  readonly source: string;
  /** For a lookup by row number. SQLite otherwise reads the whole language or collection in date order. */
  readonly byRow?: string;
  /** The same with an entry in each of its languages, where `source` has it in only one. */
  readonly everyLanguage?: string;
  /** The language of the page that reads it. An entry can come in another one. */
  readonly readIn?: string;
  /** `source` has all drafts instead of what is published. */
  readonly isDrafts?: true;
  /** `source` has a draft in it that nobody else sees. */
  readonly isPreview?: true;
  readonly fields: ReadonlyMap<string, StoredField>;
  readonly staffScope?: StoredField & { readonly directory: string };
  /** The columns of what Pakshi keeps for every entry or record, by their public names. */
  readonly system: ReadonlyMap<string, string>;
  /**
   * For records that staff approve: what everybody reads, in a table of its own with the same columns.
   * The collection itself has the latest version of each, which may wait.
   */
  readonly approved?: Collection;
  /** For a read: this is what staff have approved, and here are the latest versions. */
  readonly latest?: Collection;
}

/**
 * The fields that say what an entry is, for its title, an answer to it and whatever quotes it. What the
 * business notes beside the answer of a visitor isn't among them.
 */
export function describingFields({ definition, fields }: Collection): readonly StoredField[] {
  const all = [...fields.values()];
  if (definition.made !== "form") return all;
  const sent = sentByVisitors(definition.fields);
  return all.filter(({ name }) => Object.hasOwn(sent, name));
}

/**
 * A collection without the fields that the site hides from staff. Only the view for staff makes one,
 * and a title needs one, because whatever has a title is read by a person on the staff.
 */
export interface ShownCollection extends Collection {
  readonly isShown: true;
}

export const isForStaff = (one: FieldDefinition | CollectionDefinition) =>
  !("staff" in one && one.staff === "hidden");

/** Staff read what a visitor sent, and change nothing in it. */
const onlyRead = (field: FieldDefinition): FieldDefinition =>
  field.kind === "slug" || field.kind === "privateLink" ? field : { ...field, staff: "read" };

/** A collection as Studio may know it: without the fields that the site hides from staff. */
export function forStaffOf(
  collection: Collection,
  withAmounts = true,
  project?: (field: FieldDefinition) => FieldDefinition | undefined,
): ShownCollection {
  const { definition } = collection;
  const sent = definition.made === "form" ? sentByVisitors(fieldsOf(definition)) : {};
  const fields = [...collection.fields.values()].flatMap((stored) => {
    const { name, field } = stored;
    if (!isForStaff(field) || (!withAmounts && holdsMoney(field))) return [];
    const shown = project ? project(field) : field;
    if (!shown) return [];
    return [{ ...stored, field: Object.hasOwn(sent, name) ? onlyRead(shown) : shown }];
  });
  const own = fields.filter(({ name }) => Object.hasOwn(definition.fields, name));
  return {
    ...collection,
    definition: {
      ...definition,
      fields: Object.fromEntries(own.map(({ name, field }) => [name, field])),
    },
    fields: new Map(fields.map((stored) => [stored.name, stored])),
    isShown: true,
  };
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
  mainLanguage: string,
): Collection {
  const table = tableOf(name, definition);
  const fields = new Map(
    Object.entries(fieldsOf(definition)).map(([field, value]) => {
      const key = keyOf(field, value);
      const place = columnTypeOf(value) === null ? "more" : placeOf(table, key);
      return [field, { name: field, field: value, key, place }] as const;
    }),
  );
  const scope = definition.staffScope && fields.get(definition.staffScope);
  const collection: Collection = {
    mainLanguage,
    name,
    definition,
    table,
    source: identifier(table),
    fields,
    ...(scope &&
      scope.field.kind === "reference" && {
        staffScope: { ...scope, directory: scope.field.to },
      }),
    system: new Map(Object.entries(systemColumns[isContent(definition) ? "content" : "records"])),
  };
  if (!definition.moderated) return collection;
  // Rules about the records hold for the latest versions, and staff have nothing to do with these.
  const { capacity: _capacity, todo: _todo, ...shown } = definition;
  const theirs = `approved_${nameInSql(name)}`;
  return {
    ...collection,
    approved: { ...collection, definition: shown, table: theirs, source: identifier(theirs) },
  };
}

/** All tables of these collections, each with the columns that it needs. */
export const tablesOf = (collections: Iterable<Collection>): readonly Collection[] =>
  [...collections].flatMap((one) => (one.approved ? [one, one.approved] : [one]));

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
        "folded TEXT NOT NULL DEFAULT '{}'",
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
        "more TEXT NOT NULL DEFAULT '{}'",
        "folded TEXT NOT NULL DEFAULT '{}'",
      ];

const pathOf = (key: string) => literal(`$."${key}"`);

/** The value as it is stored, as a number, a text or JSON. */
export function storedValue({ key, place, field }: StoredField, alias: string) {
  if (place === "column") return `${alias}.${identifier(key)}`;
  if (place === "nowhere") return "NULL";
  // For choices, ->> keeps arrays as JSON text and returns SQL NULL for a cleared field.
  const isJson = columnTypeOf(field) === null;
  return `(${alias}.more ${isJson ? "->" : "->>"} ${pathOf(key)})`;
}

/** Prices saved before the site added a currency come last in either order. */
export function priceOrder(
  { key }: StoredField,
  currency: string,
  alias: string,
  direction: "asc" | "desc",
) {
  const path = literal(`$."${key}"[0]."${currency}"`);
  return `coalesce(${alias}.more ->> ${path}, ${direction === "asc" ? Number.MAX_SAFE_INTEGER : -1})`;
}

/** Takes the amounts in currencies that its field no longer has out of a price, as SQL. */
export function withoutDroppedIn({ key, field }: StoredField, alias: string) {
  if (field.kind !== "price") return undefined;
  const amounts = `json_each(${alias}.more, ${literal(`$."${key}"[0]`)})`;
  const isOurs = `key IN (${field.currencies.map(literal).join(", ")})`;
  return {
    set: `more = json_set(more, ${pathOf(key)},
      (SELECT json_array(json_group_object(key, value)) FROM ${amounts} WHERE ${isOurs}))`,
    when: `EXISTS (SELECT 1 FROM ${amounts} WHERE NOT ${isOurs})`,
  };
}

/** Another one for each row, for a private link. */
export const newToken = "lower(hex(randomblob(20)))";

/** What follows SET to change one value with SQL. Lists are given as JSON text. */
export function assignment({ key, place, field }: StoredField, value: string) {
  if (place === "column") return `${identifier(key)} = ${value}`;
  return `more = json_set(more, ${pathOf(key)}, ${holdsMany(field) ? `json(${value})` : value})`;
}
