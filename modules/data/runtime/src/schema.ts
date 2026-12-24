import { InvalidRelease, type Database, type DatabaseError, type Statement } from "@pakshi/runtime";
import type { Scalar, UniqueRule } from "@repo/data-contract";
import { defaultOf, isScalarValue, validateValues, type Field, type Value } from "@repo/fields";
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
  orDefault,
  referenceSuffix,
  storedFields,
  tableName,
  type CollectionTable,
  type FieldColumn,
  type FieldLinks,
  type Tables,
} from "./tables.js";

const quoted = (name: string) => sql.identifier(name);

/** What decides whether a stored value still means the same. Labels and rules do not. */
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

/** Names what a field holds, for a message to the site author. */
function contents(field: Field) {
  if (field.type !== "reference") return `${field.type} values`;
  return `${field.many ? "references" : "a reference"} to ${field.collection}`;
}

function columnDefinition({ field, key }: FieldColumn, tables: Tables) {
  const kind = storage(field);
  const type =
    kind === "INTEGER" || kind === "REAL" ? kind : kind === "BOOLEAN" ? "INTEGER" : "TEXT";
  const other = field.type === "reference" ? tables.get(field.collection) : undefined;
  const target = other ? sql` REFERENCES ${quoted(other.tableName)}("id")` : sql``;
  return sql`${quoted(key)} ${sql.raw(type)}${target}`;
}

function createTable({ tableName, columns }: CollectionTable, tables: Tables) {
  const definitions = [
    sql`"id" TEXT PRIMARY KEY`,
    ...[...columns.values()].map((column) => columnDefinition(column, tables)),
    sql`"version" TEXT NOT NULL`,
    sql`"created_at" TEXT NOT NULL`,
    sql`"updated_at" TEXT NOT NULL`,
    sql`"create_key" TEXT UNIQUE`,
  ];
  return sql`CREATE TABLE ${quoted(tableName)} (${sql.join(definitions, sql`, `)}) STRICT`;
}

function createLinks(
  { tableName: owner }: CollectionTable,
  { tableName: name, field }: FieldLinks,
  tables: Tables,
) {
  const other = tables.get(field.collection);
  const target = other ? sql` REFERENCES ${quoted(other.tableName)}("id")` : sql``;
  return sql`CREATE TABLE ${quoted(name)} (
    "record_id" TEXT NOT NULL REFERENCES ${quoted(owner)}("id") ON DELETE CASCADE,
    "position" INTEGER NOT NULL,
    "target_id" TEXT NOT NULL${target},
    PRIMARY KEY ("record_id", "target_id")
  ) STRICT`;
}

interface IndexRule {
  readonly name: string;
  readonly fields: readonly string[];
  readonly keys: readonly IndexKey[];
  readonly unique: boolean;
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

/** The rules of the collection, then those that its fields ask for. */
export function indexRules(target: CollectionTable) {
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
    const name = [table, kind, ...keys.map(keyName), ...conditionName(rule.when)].join("_");
    return { ...rule, keys, name };
  });
}

const collectRules = Effect.fnUntraced(function* (target: CollectionTable) {
  const rules = new Map<string, IndexRule>();
  for (const rule of indexRules(target)) {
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
) {
  const indexes = new Map([
    [
      `${table}_newest`,
      sql`CREATE INDEX ${quoted(`${table}_newest`)} ON ${quoted(table)} ("created_at" DESC, "id" DESC)`,
    ],
  ]);
  const read = ({ key, fallback }: IndexKey) => orDefault(quoted(key), fallback);
  for (const { name, keys, unique, when } of rules.values()) {
    const covered = when.length
      ? sql` WHERE ${sql.join(matching(when, read), sql` AND `)}`.inlineParams()
      : sql``;
    // Records that share every value are then already in the order a list needs.
    const parts = [...keys.map(read), ...(unique ? [] : [sql`"id"`])];
    indexes.set(
      name,
      sql`CREATE ${sql.raw(unique ? "UNIQUE INDEX" : "INDEX")} ${quoted(name)}
        ON ${quoted(table)} (${sql.join(parts, sql`, `)})${covered}`,
    );
  }
  for (const { tableName: link } of links.values())
    indexes.set(
      `${link}_by_target`,
      sql`CREATE INDEX ${quoted(`${link}_by_target`)} ON ${quoted(link)} ("target_id")`,
    );
  return indexes;
}

interface Installed {
  readonly name: string;
  readonly parent: string;
}

function refuse(message: string) {
  return new InvalidRelease({ message });
}

/** Checks every stored value as a write would. An empty value counts as missing. */
const checkValues = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  { table }: CollectionTable,
  { field, column }: FieldColumn,
) {
  const decode = (value: string | number): Value =>
    storage(field) === "JSON" ? JSON.parse(String(value)) : value;
  const size = 500;
  const refused: Value[] = [];
  let empty = 0;
  let last = "";
  for (;;) {
    const rows = yield* run(
      db
        .select({ id: table.id, value: sql`${column}`.mapWith(decode) })
        .from(table)
        .where(and(gt(table.id, last), isNotNull(column)))
        .orderBy(asc(table.id))
        .limit(size),
    );
    for (const { value } of rows) {
      const errors = validateValues({ value: field }, { value }, true);
      if (errors.value === "required") empty += 1;
      else if (Object.keys(errors).length) refused.push(value);
    }
    if (rows.length < size) return { empty, refused };
    last = rows.at(-1)?.id ?? last;
  }
});

/** Refuses values the release cannot hold. Returns the defaults that stored records need. */
const checkFields = Effect.fnUntraced(function* (
  database: Database["Service"],
  target: CollectionTable,
  stored: ReadonlyMap<string, Field>,
) {
  const { db, run } = database;
  const { collection, table } = target;
  const filled = new Map<string, Value>();
  for (const [name, entry] of [...target.columns, ...target.links]) {
    const { field, key } = entry;
    const path = `${collection}.${name}`;
    const before = stored.get(key);
    if (before && storage(before) !== storage(field))
      return yield* refuse(
        `${path} already stores ${contents(before)} and cannot hold ${contents(field)}. Give the new field its own key, such as key: "${name}2", or restore the old definition.`,
      );
    const isColumn = "column" in entry;
    const changed = before && JSON.stringify(meaning(before)) !== JSON.stringify(meaning(field));
    const tightened = before && field.required && !before.required;
    const { empty, refused } =
      isColumn && (changed || tightened)
        ? yield* checkValues(database, target, entry)
        : { empty: 0, refused: [] };
    if (refused.length) {
      const removed =
        before?.type === "select"
          ? before.options.filter((option) => refused.includes(option))
          : [];
      const inUse = removed.length
        ? ` Options still in use: ${removed.map((option) => `"${option}"`).join(", ")}.`
        : "";
      return yield* refuse(
        `${path} no longer accepts every stored value. Records affected: ${refused.length}.${inUse} Keep accepting them until those records have changed.`,
      );
    }
    if (field.required) {
      // A release without this field may have run since, and saved records that lack it.
      const absent = isColumn
        ? isNull(entry.column)
        : notExists(
            db
              .select({ found: sql`1` })
              .from(entry.table)
              .where(eq(entry.table.record, table.id)),
          );
      const [row] = yield* run(
        db
          .select({ total: count() })
          .from(table)
          .where(before && absent),
      );
      const absences = row?.total ?? 0;
      // What the live release reads for these records, if this one still accepts it.
      const earlier = before?.required ? defaultOf(before) : undefined;
      const kept = earlier !== undefined && isScalarValue(field, earlier);
      const preset = kept ? earlier : defaultOf(field);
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
      GROUP BY ${sql.join(keys, sql`, `)} HAVING count(*) > 1)`),
  );
  const when = rule.when.map(({ field, values }) => `${field} is ${values.join(" or ")}`);
  const scope = when.length ? ` when ${when.join(" and ")}` : "";
  if (row?.total)
    return yield* refuse(
      `${collection} allows one record per ${rule.fields.join(" and ")}${scope}. Combinations stored more than once: ${row.total}. Change those records first.`,
    );
});

/**
 * Compares the release with what is stored and returns the additive change to make.
 * `hides` lets stored fields disappear, for a release that has run here before.
 */
export const prepareSchema = Effect.fnUntraced(function* (
  database: Database["Service"],
  tables: Tables,
  hides: boolean,
): Effect.fn.Return<Effect.Effect<void, DatabaseError>, DatabaseError | InvalidRelease> {
  const { db, run, batch } = database;
  const installed = yield* run(
    db.all<Installed>(sql`SELECT name, tbl_name AS parent FROM sqlite_schema
      WHERE tbl_name GLOB 'data_*' AND sql IS NOT NULL`),
  );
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
    if (hides) continue;
    const total = yield* countStored(tableName(collection), sql`1`);
    if (total)
      return yield* refuse(
        `The collection ${collection} disappeared. Records stored: ${total}. Restore the collection.`,
      );
  }

  for (const target of tables.values()) {
    const { collection, columns, links } = target;
    const stored = new Map(
      known.get(collection)?.map(({ key, definition: field }) => [key, field] as const),
    );
    const isNew = !present.has(target.tableName);
    const filled = isNew ? new Map<string, Value>() : yield* checkFields(database, target, stored);
    if (isNew) execute(createTable(target, tables));
    else {
      const current = new Set([...columns.values(), ...links.values()].map(({ key }) => key));
      for (const [key, field] of hides ? [] : stored) {
        if (current.has(key)) continue;
        const reference = field.type === "reference";
        const total =
          reference && field.many
            ? yield* countStored(`${target.tableName}_${key}`, sql`1`)
            : yield* countStored(target.tableName, sql`${quoted(key)} IS NOT NULL`);
        const own = reference && !field.many ? key.slice(0, -referenceSuffix.length) : key;
        if (total)
          return yield* refuse(
            `${collection}.${own} disappeared. Records with a value: ${total}. If you renamed the field, set key: "${own}" on the new one. Otherwise restore it.`,
          );
      }
      for (const column of columns.values())
        if (!stored.has(column.key))
          execute(
            sql`ALTER TABLE ${quoted(target.tableName)} ADD COLUMN ${columnDefinition(column, tables)}`,
          );
      for (const [key, value] of filled)
        execute(
          sql`UPDATE ${quoted(target.tableName)} SET ${quoted(key)} = ${value} WHERE ${quoted(key)} IS NULL`,
        );
    }
    for (const link of links.values())
      if (!present.has(link.tableName)) execute(createLinks(target, link, tables));

    const rules = yield* collectRules(target);
    const indexes = createIndexes(target, rules);
    const owned = new Set([target.tableName, ...[...links.values()].map((link) => link.tableName)]);
    for (const { name, parent } of installed)
      if (owned.has(parent) && name !== parent && !indexes.has(name))
        execute(sql`DROP INDEX ${quoted(name)}`);
    for (const rule of isNew ? [] : rules.values())
      if (
        rule.unique &&
        (!present.has(rule.name) || [...rule.keys, ...rule.when].some(({ key }) => filled.has(key)))
      )
        yield* checkUnique(database, target, rule, stored, filled);
    for (const [name, statement] of indexes) if (!present.has(name)) execute(statement);

    for (const { key, field } of [...columns.values(), ...links.values()])
      if (JSON.stringify(stored.get(key)) !== JSON.stringify(field))
        statements.push(
          db
            .insert(storedFields)
            .values({ collection, key, definition: field })
            .onConflictDoUpdate({
              target: [storedFields.collection, storedFields.key],
              set: { definition: field },
            }),
        );
  }
  const [first, ...rest] = statements;
  return first ? Effect.asVoid(batch([first, ...rest])) : Effect.void;
});
