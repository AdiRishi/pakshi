import { InvalidRelease, type Database, type DatabaseError, type Statement } from "@pakshi/runtime";
import {
  blocksIn,
  defaultOf,
  isGroup,
  limitsOf,
  mediaReferences,
  validateValues,
  type Field,
  type Fields,
  type Value,
  type Values,
} from "@repo/fields";
import type { Scalar, UniqueRule } from "@repo/fields/site";
import {
  and,
  asc,
  count,
  eq,
  gt,
  isNotNull,
  isNull,
  notExists,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import {
  fieldOfKey,
  orDefault,
  type CollectionTable,
  type FieldColumn,
  type FieldLinks,
  type StoredFields,
  type Tables,
} from "./tables.js";

const quoted = (name: string) => sql.identifier(name);

/**
 * D1 allows 100 columns, but also only 100 bound values in the statement that writes a row.
 * A field that a release no longer has still keeps its column.
 */
const maxColumns = 95;

type Scopes = readonly [readonly string[], ...(readonly string[])[]];

/** What differs between the modules that store collections. */
export interface Layout {
  /** Every table's name starts with this, such as "data_". */
  readonly prefix: string;
  readonly storedFields: StoredFields;
  readonly tableName: (collection: string) => string;
  /** SQL for the columns every row has besides its fields. */
  readonly columns: readonly string[];
  /** The table whose `id` a reference to this collection holds, if this module has it. */
  readonly pointsAt: (collection: string) => string | undefined;
  /** Indexes that every collection has, by what follows the table's name. */
  readonly indexes: Readonly<Record<string, (name: SQL, table: SQL) => SQL>>;
  /** The column that tells records apart when a record has several rows. */
  readonly record: string;
  /** A rule gets one index for each of these lists, whose columns come before its fields. */
  readonly scopes: (within: readonly string[]) => Scopes;
  /** Columns that end an index, so that rows with the same values are in the order of a list. */
  readonly tail: readonly string[];
  /** Columns that a unique rule applies within, such as the language. */
  readonly within: (target: CollectionTable, rule: Rule) => readonly string[];
  /** Limits indexes and required fields to these rows. */
  readonly only?: SQL;
  /** Whether an index can enforce a unique rule. Otherwise the module checks it on each write. */
  readonly enforced: boolean;
  /**
   * Whether writes keep the values of fields inside a group or a block that a release does not
   * have. Those fields can then be renamed with a key, or hidden by a rollback.
   */
  readonly keepsNested: boolean;
  /** What else an author can do with a field that still has values, besides renaming or clearing it. */
  readonly dropped?: string;
}

/** What a stored value means, apart from the limits of its field. Labels and rules do not count. */
function meaning(field: Field): Field {
  switch (field.type) {
    case "money":
      return { type: field.type, currency: field.currency };
    case "select":
      return { type: field.type, options: field.options };
    case "reference":
      return { type: field.type, collection: field.collection, many: field.many === true };
    case "list":
      return { type: field.type, of: field.of };
    case "media":
      return { type: field.type, private: field.private === true };
    case "group":
      return { type: field.type, fields: field.fields };
    case "blocks":
      return { type: field.type, blocks: field.blocks };
    default:
      return { type: field.type };
  }
}

function storage(field: Field) {
  switch (field.type) {
    case "integer":
    case "money":
      return "INTEGER";
    case "boolean":
      return "BOOLEAN";
    case "number":
      return "REAL";
    case "reference":
      return `${field.many ? "links" : "reference"} to ${field.collection}`;
    case "list":
    case "group":
    case "blocks":
    case "richText":
      return "JSON";
    default:
      return "TEXT";
  }
}

/** Whether one column can hold the values of both. If not, `prepareSchema` refuses the release. */
export const sameStorage = (before: Field, after: Field) => storage(before) === storage(after);

/** Names what a field holds, for a message to the site author. */
function contents(field: Field) {
  if (field.type !== "reference") return `${field.type} values`;
  return `${field.many ? "references" : "a reference"} to ${field.collection}`;
}

export const cannotHold = (collection: string, name: string, before: Field, after: Field) =>
  `${collection}.${name} already stores ${contents(before)} and cannot hold ${contents(after)}. Give the new field its own key, such as key: "${name}2", or restore the old definition.`;

function pointer(field: Field, { pointsAt }: Layout) {
  const target = field.type === "reference" ? pointsAt(field.collection) : undefined;
  return target ? sql` REFERENCES ${quoted(target)}("id")` : sql``;
}

function columnDefinition({ field, key }: FieldColumn, layout: Layout) {
  const kind = storage(field);
  const type =
    kind === "INTEGER" || kind === "REAL" ? kind : kind === "BOOLEAN" ? "INTEGER" : "TEXT";
  return sql`${quoted(key)} ${sql.raw(type)}${pointer(field, layout)}`;
}

function createTable({ tableName, columns }: CollectionTable, layout: Layout) {
  const definitions = [
    ...layout.columns.map((column) => sql.raw(column)),
    ...[...columns.values()].map((column) => columnDefinition(column, layout)),
  ];
  return sql`CREATE TABLE ${quoted(tableName)} (${sql.join(definitions, sql`, `)}) STRICT`;
}

function createLinks(
  { tableName: owner, rowId }: CollectionTable,
  { tableName: name, field }: FieldLinks,
  layout: Layout,
) {
  return sql`CREATE TABLE ${quoted(name)} (
    "record_id" TEXT NOT NULL REFERENCES ${quoted(owner)}(${quoted(rowId.name)}) ON DELETE CASCADE,
    "position" INTEGER NOT NULL,
    "target_id" TEXT NOT NULL${pointer(field, layout)},
    PRIMARY KEY ("record_id", "target_id")
  ) STRICT`;
}

export interface Rule {
  readonly fields: readonly string[];
  readonly unique: boolean;
}

interface IndexRule extends Rule {
  /** Its index for each scope. The name of the first one also stands for the rule. */
  readonly indexes: readonly { readonly name: string; readonly scope: readonly string[] }[];
  readonly name: string;
  /** The stored columns of its fields. */
  readonly keys: readonly IndexKey[];
  readonly within: readonly string[];
  /** Which records a unique rule covers. Every other rule covers all of them. */
  readonly when: readonly Condition[];
}

/** A column in an index, which holds the default of a field in place of a missing value. */
interface IndexKey {
  readonly key: string;
  readonly fallback: Scalar | undefined;
}

interface Condition extends IndexKey {
  readonly field: string;
  readonly values: readonly Scalar[];
}

const byText = (a: string, b: string) => (a < b ? -1 : 1);

/** Sorted, so that writing the same condition in another order changes nothing. */
function conditionsOf({ columns }: CollectionTable, rule: UniqueRule): Condition[] {
  if (!("when" in rule)) return [];
  return Object.entries(rule.when)
    .map(([field, value]) => {
      const { key = field, fallback } = columns.get(field) ?? { fallback: undefined };
      const values = Predicate.isObject(value)
        ? Object.keys(value)
            .filter((option) => value[option])
            .toSorted(byText)
        : [value];
      return { field, key, fallback, values };
    })
    .toSorted((a, b) => byText(a.key, b.key));
}

/** SQLite ignores case in the name of an index, so a capital letter is written as `^` and itself. */
function nameOf(value: Scalar) {
  return encodeURIComponent(value)
    .replaceAll("'", "%27")
    .replaceAll(/[A-Z]/gu, (letter) => "^" + letter.toLowerCase());
}

function keyName({ key, fallback }: IndexKey) {
  return fallback === undefined ? key : key + "?" + nameOf(fallback);
}

/** The name of an index holds its defaults and condition, so that a changed one replaces it. */
function conditionName(when: readonly Condition[]) {
  const parts = when.map(
    (condition) => keyName(condition) + "=" + condition.values.map(nameOf).join(","),
  );
  return parts.length ? ["when_" + parts.join("&")] : [];
}

function matching(when: readonly Condition[], read: (key: IndexKey) => SQLWrapper) {
  return when.map((condition) => {
    const options = condition.values.map((value) => sql`${value}`);
    return sql`${read(condition)} IN (${sql.join(options, sql`, `)})`;
  });
}

/**
 * Tables and indexes share one namespace in SQLite. No field or collection can have a colon in
 * its name, so an index never takes the name of a table.
 */
const indexName = (table: string, name: string) => `${table}:${name}`;

/** The rules of the collection, then those that its fields ask for. */
export function indexRules(target: CollectionTable, layout: Layout) {
  const { tableName: table, columns, definition, fields } = target;
  const { indexes = [], unique = [] } = definition;
  const single = Object.entries(fields).flatMap(([name, field]) => {
    // Deleting a record looks up whatever points at it.
    const lookedUp = field.type === "reference" && !field.many;
    return field.unique || lookedUp
      ? [{ fields: [name], unique: field.unique === true, when: [] }]
      : [];
  });
  return [
    ...indexes.map((names) => ({ fields: names, unique: false, when: [] })),
    ...unique.map((rule) => ({
      fields: "when" in rule ? rule.fields : rule,
      unique: true,
      when: conditionsOf(target, rule),
    })),
    ...single,
  ].map((rule): IndexRule => {
    const keys = rule.fields.flatMap((name) => columns.get(name) ?? []);
    const kind = rule.unique ? "one_per" : "by";
    const nameWithin = (scope: readonly string[]) =>
      indexName(
        table,
        [kind, ...scope, ...keys.map(keyName), ...conditionName(rule.when)].join("_"),
      );
    const within = layout.within(target, rule);
    const scopes = layout.scopes(within);
    const indexes = scopes.map((scope) => ({ name: nameWithin(scope), scope }));
    return { ...rule, keys, within, name: nameWithin(scopes[0]), indexes };
  });
}

const collectRules = Effect.fnUntraced(function* (target: CollectionTable, layout: Layout) {
  const rules = new Map<string, IndexRule>();
  for (const rule of indexRules(target, layout)) {
    const other = rules.get(rule.name);
    if (other && other.keys.map(keyName).join() !== rule.keys.map(keyName).join())
      return yield* refuse(
        `${target.collection} has two rules with the same stored name, one for ${other.fields.join(" and ")} and one for ${rule.fields.join(" and ")}. Rename one of those fields.`,
      );
    rules.set(rule.name, rule);
  }
  return rules;
});

function createIndexes(
  { tableName: table, links }: CollectionTable,
  rules: ReadonlyMap<string, IndexRule>,
  layout: Layout,
) {
  const indexes = new Map(
    Object.entries(layout.indexes).map(([kind, create]) => {
      const name = indexName(table, kind);
      return [name, create(sql`${quoted(name)}`, sql`${quoted(table)}`)];
    }),
  );
  const read = ({ key, fallback }: IndexKey) => orDefault(quoted(key), fallback);
  for (const { indexes: own, keys, unique, when } of rules.values()) {
    const enforced = unique && layout.enforced;
    const conditions = [...(layout.only ? [layout.only] : []), ...matching(when, read)];
    const covered = conditions.length
      ? sql` WHERE ${sql.join(conditions, sql` AND `)}`.inlineParams()
      : sql``;
    for (const { name, scope } of own) {
      const tail = enforced ? [] : layout.tail.filter((column) => !scope.includes(column));
      const parts = [...scope.map(quoted), ...keys.map(read), ...tail.map(quoted)];
      indexes.set(
        name,
        sql`CREATE ${sql.raw(enforced ? "UNIQUE INDEX" : "INDEX")} ${quoted(name)}
          ON ${quoted(table)} (${sql.join(parts, sql`, `)})${covered}`,
      );
    }
  }
  for (const { tableName: link } of links.values()) {
    const name = indexName(link, "by_target");
    indexes.set(name, sql`CREATE INDEX ${quoted(name)} ON ${quoted(link)} ("target_id")`);
  }
  return indexes;
}

interface Installed {
  readonly name: string;
  readonly parent: string;
}

export function refuse(message: string) {
  return new InvalidRelease({ message });
}

export const disappeared = (collection: string, name: string, total: number, keep = "restore it") =>
  `${collection}.${name} disappeared. Records with a value: ${total}. If you renamed the field, set key: "${name.split(".").at(-1)}" on the new one. Otherwise clear those values first, or ${keep}. After a rollback, restore the field to see them.`;

export const collectionDisappeared = (collection: string, total: number) =>
  `The collection ${collection} disappeared. Records stored: ${total}. Restore the collection.`;

export const refusesStored = (path: string, total: number, detail = "") =>
  `${path} no longer accepts every stored value. Records affected: ${total}.${detail} Keep accepting them until those records have changed.`;

/** A public file cannot become private or the other way round, so its field cannot either. */
export const switchesFiles = (path: string, total: number) =>
  `${path} already has files, and this release changes whether they are private. Records with such a file: ${total}. A file cannot change. Add a new field with its own key, upload the files again for it, then clear and remove the old one.`;

/**
 * Whether this value names a file in a field that is now for the other kind. What the running
 * release says about a field counts more than `stored`, which can be of one that never went live.
 */
export function hasSwitchedFile(
  value: Value,
  after: Field,
  stored: Field | undefined,
  running: Field | undefined,
) {
  const before = new Map(
    [stored, running].flatMap((field) =>
      field
        ? mediaReferences({ value: field }, { value }).map(
            (file) => [file.path, file.private] as const,
          )
        : [],
    ),
  );
  return mediaReferences({ value: after }, { value }).some(
    (file) => (before.get(file.path) ?? file.private) !== file.private,
  );
}

/** Whether values stored under one definition need another look under the next. */
export const changesMeaning = (before: Field, after: Field) =>
  JSON.stringify([meaning(before), limitsOf(before)]) !==
  JSON.stringify([meaning(after), limitsOf(after)]);

/** The part of a field that a release hides. An entry can go without it, whatever it says. */
function hiddenPart(field: Field): Field {
  const { required: _required, ...rest } = field;
  return rest;
}

function joinParts(before: Fields, after: Fields): Fields {
  const hidden = Object.entries(before).filter(([name]) => !Object.hasOwn(after, name));
  return {
    ...Object.fromEntries(hidden.map(([name, field]) => [name, hiddenPart(field)])),
    ...Object.fromEntries(
      Object.entries(after).map(([name, field]) => [name, withHiddenParts(before[name], field)]),
    ),
  };
}

/** The new definition, with the parts of the old one that stored values can still have. */
function withHiddenParts(before: Field | undefined, after: Field): Field {
  if (before?.type === "group" && after.type === "group")
    return { ...after, fields: joinParts(before.fields, after.fields) };
  if (before?.type !== "blocks" || after.type !== "blocks") return after;
  const blocks = Object.entries(after.blocks).map(([kind, parts]) => [
    kind,
    joinParts(before.blocks[kind] ?? {}, parts),
  ]);
  return { ...after, blocks: Object.fromEntries(blocks) };
}

/**
 * What a stored field means to the release that is running. Its own definition counts, with the
 * parts that it hides. A prepared release can already have added a unique rule, and the live site
 * follows that one too. A field that the running release lacks may be missing.
 */
export function runningDefinition(stored: Field, own: Field | undefined): Field {
  if (!own) return hiddenPart(stored);
  const field = withHiddenParts(stored, own);
  return stored.unique ? { ...field, unique: true } : field;
}

interface Shown {
  readonly value: Value;
  readonly hidden: ReadonlySet<string>;
}

/** Separates a stored value from the parts that its field no longer has, named by their paths. */
export function withoutHidden(field: Field, value: Value): Shown {
  const hidden = new Set<string>();
  function visit(field: Field, value: Value, path: string): Value {
    if (field.type === "group" && isGroup(value)) return visitAll(field.fields, value, path);
    if (field.type !== "blocks") return value;
    return blocksIn(value).map((block) => {
      const members = Object.hasOwn(field.blocks, block.type)
        ? field.blocks[block.type]
        : undefined;
      return members
        ? { ...block, data: visitAll(members, block.data, `${path}.${block.type}`) }
        : block;
    });
  }
  function visitAll(fields: Fields, values: Values, path: string): Values {
    return Object.fromEntries(
      Object.entries(values).flatMap(([name, value]) => {
        const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
        if (field) return [[name, visit(field, value, `${path}.${name}`)]];
        hidden.add(`${path}.${name}`);
        return [];
      }),
    );
  }
  return { value: visit(field, value, ""), hidden };
}

/**
 * The parts of a stored value that a release would hide although it may not. With `shown`, only
 * the parts that one of those definitions has count.
 */
export function lostParts(
  value: Value,
  next: Field,
  shown?: readonly Field[],
): ReadonlySet<string> {
  const seen = shown?.map((field) => withoutHidden(field, value).value) ?? [value];
  return new Set(seen.flatMap((part) => [...withoutHidden(next, part).hidden]));
}

/** How each of these releases defines the field that is stored under this name. */
export const definitionsOf = (
  releases: readonly Tables[],
  collection: string,
  name: string,
): readonly Field[] =>
  releases
    .flatMap((release) => release.get(collection) ?? [])
    .flatMap(({ columns, links }) => [...columns.values(), ...links.values()])
    .flatMap(({ key, field }) => (fieldOfKey(key, field) === name ? [field] : []));

/** Checks every stored value as a write would. An empty value counts as missing. */
const checkValues = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  { table, rowId }: CollectionTable,
  { field, column }: FieldColumn,
  keepsNested: boolean,
  lost: (value: Value) => Iterable<string>,
) {
  const decode = (value: string | number): Value =>
    storage(field) === "JSON" ? JSON.parse(String(value)) : value;
  const size = 500;
  const refused: Value[] = [];
  const hidden = new Map<string, number>();
  let empty = 0;
  let last = "";
  for (;;) {
    const rows = yield* run(
      db
        .select({ id: sql<string>`${rowId}`, value: sql`${column}`.mapWith(decode) })
        .from(table)
        .where(and(gt(rowId, last), isNotNull(column)))
        .orderBy(asc(rowId))
        .limit(size),
    );
    for (const { value: stored } of rows) {
      for (const path of lost(stored)) hidden.set(path, (hidden.get(path) ?? 0) + 1);
      const { value } = keepsNested ? withoutHidden(field, stored) : { value: stored };
      const errors = validateValues({ value: field }, { value }, true);
      if (errors.value === "required") empty += 1;
      else if (Object.keys(errors).length) refused.push(stored);
    }
    if (rows.length < size) return { empty, refused, hidden };
    last = rows.at(-1)?.id ?? last;
  }
});

/** What this environment runs now, and whether a release may hide what it stored. */
export interface Situation {
  /** Lets stored data disappear from view, except what a release in `shown` shows. */
  readonly hides: boolean;
  readonly shown: readonly Tables[];
  /**
   * The tables of the release that visitors see now. The stored definitions can belong to a later
   * one that was prepared and abandoned, while the live one kept writing.
   */
  readonly live: Tables | undefined;
}

/** The definitions a collection is written with now, by storage key. */
export function writtenAs(
  stored: ReadonlyMap<string, Field>,
  live: Pick<CollectionTable, "columns" | "links"> | undefined,
): ReadonlyMap<string, Field> {
  const running = live ? [...live.columns.values(), ...live.links.values()] : [];
  return new Map([...stored, ...running.map(({ key, field }) => [key, field] as const)]);
}

/** Refuses values the release cannot hold. Returns the defaults that `settleSchema` will fill in. */
const checkFields = Effect.fnUntraced(function* (
  database: Database["Service"],
  target: CollectionTable,
  stored: ReadonlyMap<string, Field>,
  written: ReadonlyMap<string, Field>,
  { only, keepsNested }: Layout,
  guards: (key: string, field: Field) => readonly Field[] | undefined,
) {
  const { db, run } = database;
  const { collection, table, rowId } = target;
  const filled = new Map<string, Value>();
  for (const [name, entry] of [...target.columns, ...target.links]) {
    const { field, key } = entry;
    const path = `${collection}.${name}`;
    const before = written.get(key);
    if (before && !sameStorage(before, field))
      return yield* refuse(cannotHold(collection, name, before, field));
    const isColumn = "column" in entry;
    const changed = [before, stored.get(key)].some(
      (known) => known && changesMeaning(known, field),
    );
    const tightened = before && field.required && !before.required;
    let switched = 0;
    const { empty, refused, hidden } =
      isColumn && (changed || tightened)
        ? yield* checkValues(database, target, entry, keepsNested, (value) => {
            if (hasSwitchedFile(value, field, stored.get(key), before)) switched += 1;
            return keepsNested ? lostParts(value, field, guards(key, field)) : [];
          })
        : { empty: 0, refused: [], hidden: new Map<string, number>() };
    const [lost] = hidden;
    if (lost) return yield* refuse(disappeared(collection, name + lost[0], lost[1]));
    if (switched) return yield* refuse(switchesFiles(path, switched));
    if (refused.length) {
      const removed =
        before?.type === "select"
          ? before.options.filter((option) => refused.includes(option))
          : [];
      const inUse = removed.length
        ? ` Options still in use: ${removed.map((option) => `"${option}"`).join(", ")}.`
        : "";
      return yield* refuse(refusesStored(path, refused.length, inUse));
    }
    if (field.required) {
      // A release without this field may have run since, and saved records that lack it.
      const absent = isColumn
        ? isNull(entry.column)
        : notExists(
            db
              .select({ found: sql`1` })
              .from(entry.table)
              .where(eq(entry.table.record, rowId)),
          );
      const [row] = yield* run(
        db
          .select({ total: count() })
          .from(table)
          .where(and(before && absent, only)),
      );
      const absences = row?.total ?? 0;
      const preset = defaultOf(field);
      if (absences && preset !== undefined) filled.set(key, preset);
      const missing = preset === undefined ? empty + absences : empty;
      if (missing)
        return yield* refuse(
          `${path} is required. Records without a value: ${missing}. Release it without required, fill in those records, then make it required.`,
        );
    }
  }
  return filled;
});

const checkUnique = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  { collection, tableName: table }: CollectionTable,
  rule: IndexRule,
  stored: ReadonlyMap<string, Field>,
  filled: ReadonlyMap<string, Value>,
  record: string,
) {
  // The change has not been made yet, so read each column as it will be.
  const later = ({ key }: IndexKey) => {
    const preset = filled.get(key) ?? null;
    return stored.has(key) ? sql`coalesce(${quoted(key)}, ${preset})` : sql`${preset}`;
  };
  const keys = rule.keys.map(later);
  const covered = [...keys.map((key) => sql`${key} IS NOT NULL`), ...matching(rule.when, later)];
  const [row] = yield* run(
    db.all<{ total: number }>(sql`SELECT count(*) AS total FROM (
      SELECT 1 FROM ${quoted(table)} WHERE ${sql.join(covered, sql` AND `)}
      GROUP BY ${sql.join([...rule.within.map(quoted), ...keys], sql`, `)}
      HAVING count(DISTINCT ${quoted(record)}) > 1)`),
  );
  const when = rule.when.map(({ field, values }) => `${field} is ${values.join(" or ")}`);
  const scope = when.length ? ` when ${when.join(" and ")}` : "";
  if (row?.total)
    return yield* refuse(
      `${collection} allows one record per ${rule.fields.join(" and ")}${scope}. Combinations stored more than once: ${row.total}. Change those records first.`,
    );
});

const readInstalled = ({ db, run }: Pick<Database["Service"], "db" | "run">, prefix: string) =>
  run(
    db.all<Installed>(sql`SELECT name, tbl_name AS parent FROM sqlite_schema
      WHERE tbl_name GLOB ${prefix + "*"} AND sql IS NOT NULL`),
  );

/**
 * Finishes what `prepareSchema` leaves for later, because a release that is still waiting must not
 * weaken a rule of the live one or write values that nobody asked for. The old indexes go first,
 * so a default never meets a rule that this release does not have.
 */
export const settleSchema = Effect.fnUntraced(function* (
  database: Database["Service"],
  tables: Tables,
  layout: Layout,
) {
  const installed = yield* readInstalled(database, layout.prefix);
  const problems: string[] = [];
  for (const target of tables.values())
    yield* settleTable(database, target, layout, installed).pipe(
      Effect.catch(({ message }) => Effect.sync(() => problems.push(message))),
    );
  if (problems.length) return yield* refuse(problems.join(" "));
});

const settleTable = Effect.fnUntraced(function* (
  database: Database["Service"],
  target: CollectionTable,
  layout: Layout,
  installed: readonly Installed[],
) {
  const { db, run, batch } = database;
  const { collection, tableName, columns, links } = target;
  const { storedFields } = layout;
  const known = yield* run(
    db.select().from(storedFields).where(eq(storedFields.collection, collection)),
  );
  const stored = new Map(known.map(({ key, definition }) => [key, definition]));
  const rules = yield* collectRules(target, layout);
  const indexes = createIndexes(target, rules, layout);
  const owned = new Set([tableName, ...[...links.values()].map((link) => link.tableName)]);
  const drops = installed.flatMap(({ name, parent }) =>
    owned.has(parent) && name !== parent && !indexes.has(name)
      ? [db.run(sql`DROP INDEX ${quoted(name)}`)]
      : [],
  );
  const fills = [...columns.values()].flatMap(({ key, fallback }) =>
    fallback === undefined
      ? []
      : [
          db.run(
            sql`UPDATE ${quoted(tableName)} SET ${quoted(key)} = ${fallback} WHERE ${and(sql`${quoted(key)} IS NULL`, layout.only)}`,
          ),
        ],
  );
  // An abandoned release leaves its definitions behind, together with its indexes.
  const definitions = saveDefinitions(database, target, stored, layout);
  const [first, ...rest] = [...drops, ...fills, ...definitions];
  if (first) yield* batch([first, ...rest]);
  const present = new Set(installed.map(({ name }) => name));
  for (const [name, create] of indexes) {
    if (present.has(name)) continue;
    const rule = rules.get(name);
    if (rule?.unique)
      yield* checkUnique(
        database,
        target,
        rule,
        writtenAs(new Map(), target),
        new Map(),
        layout.record,
      );
    yield* run(db.run(create));
  }
});

function saveDefinitions(
  { db }: Pick<Database["Service"], "db">,
  { collection, columns, links }: CollectionTable,
  stored: ReadonlyMap<string, Field>,
  { storedFields, keepsNested }: Layout,
) {
  return [...columns.values(), ...links.values()].flatMap(({ key, field: current }) => {
    const before = stored.get(key);
    const field = keepsNested ? withHiddenParts(before, current) : current;
    if (JSON.stringify(before) === JSON.stringify(field)) return [];
    return [
      db
        .insert(storedFields)
        .values({ collection, key, definition: field })
        .onConflictDoUpdate({
          target: [storedFields.collection, storedFields.key],
          set: { definition: field },
        }),
    ];
  });
}

/** Compares the release with what is stored and returns the additive change to make. */
export const prepareSchema = Effect.fnUntraced(function* (
  database: Database["Service"],
  tables: Tables,
  layout: Layout,
  { hides, live, shown }: Situation,
): Effect.fn.Return<Effect.Effect<void, DatabaseError>, DatabaseError | InvalidRelease> {
  const { db, run, batch } = database;
  const { prefix, storedFields, tableName } = layout;
  const installed = yield* readInstalled(database, prefix);
  const present = new Set(installed.map(({ name }) => name));
  const known = Map.groupBy(yield* run(db.select().from(storedFields)), (row) => row.collection);
  const statements: Statement[] = [];
  const execute = (statement: SQL) => {
    statements.push(db.run(statement));
  };
  const countStored = Effect.fnUntraced(function* (table: string, condition: SQL) {
    const [row] = yield* run(
      db.all<{ total: number }>(
        sql`SELECT count(*) AS total FROM ${quoted(table)} WHERE ${condition}`,
      ),
    );
    return row?.total ?? 0;
  });

  const owners = new Map([...tables.values()].map((table) => [table.tableName, table.collection]));
  for (const collection of known.keys()) {
    if (tables.has(collection)) continue;
    const owner = owners.get(tableName(collection));
    if (owner)
      return yield* refuse(
        `The collection ${owner} would use the table of the earlier collection ${collection}. Restore the name ${collection}, or choose a name that differs in more than capital letters and underscores.`,
      );
    if (hides && !shown.some((earlier) => earlier.has(collection))) continue;
    const total = yield* countStored(tableName(collection), sql`1`);
    if (total) return yield* refuse(collectionDisappeared(collection, total));
  }

  for (const target of tables.values()) {
    const { collection, columns, links } = target;
    const stored = new Map(
      known.get(collection)?.map(({ key, definition: field }) => [key, field] as const),
    );
    const running = live?.get(collection);
    const guards = (key: string, field: Field) =>
      hides ? definitionsOf(shown, collection, fieldOfKey(key, field)) : undefined;
    const kept = [...stored].flatMap(([key, field]) =>
      field.type === "reference" && field.many ? [] : [key],
    );
    const total = new Set([...kept, ...[...columns.values()].map(({ key }) => key)]).size;
    if (total + layout.columns.length > maxColumns)
      return yield* refuse(
        `${collection} needs ${total + layout.columns.length} columns, and a table can have ${maxColumns}. Fields that were removed still count. Group fields that are edited together.`,
      );
    const isNew = !present.has(target.tableName);
    const filled = isNew
      ? new Map<string, Value>()
      : yield* checkFields(database, target, stored, writtenAs(stored, running), layout, guards);
    if (isNew) execute(createTable(target, layout));
    else {
      const current = new Set([...columns.values(), ...links.values()].map(({ key }) => key));
      for (const [key, field] of stored) {
        if (current.has(key) || guards(key, field)?.length === 0) continue;
        const reference = field.type === "reference";
        const total =
          reference && field.many
            ? yield* countStored(`${target.tableName}_${key}`, sql`1`)
            : yield* countStored(target.tableName, sql`${quoted(key)} IS NOT NULL`);
        if (total)
          return yield* refuse(
            disappeared(collection, fieldOfKey(key, field), total, layout.dropped),
          );
      }
      for (const column of columns.values())
        if (!stored.has(column.key))
          execute(
            sql`ALTER TABLE ${quoted(target.tableName)} ADD COLUMN ${columnDefinition(column, layout)}`,
          );
    }
    for (const link of links.values())
      if (!present.has(link.tableName)) execute(createLinks(target, link, layout));

    const rules = yield* collectRules(target, layout);
    const indexes = createIndexes(target, rules, layout);
    const followed = running && (yield* collectRules(running, layout));
    for (const rule of isNew ? [] : rules.values())
      if (
        rule.unique &&
        (!present.has(rule.name) ||
          followed?.has(rule.name) === false ||
          [...rule.keys, ...rule.when].some(({ key }) => filled.has(key)))
      )
        yield* checkUnique(database, target, rule, stored, filled, layout.record);
    for (const [name, statement] of indexes) if (!present.has(name)) execute(statement);

    statements.push(...saveDefinitions(database, target, stored, layout));
  }
  const [first, ...rest] = statements;
  return first ? Effect.asVoid(batch([first, ...rest])) : Effect.void;
});
