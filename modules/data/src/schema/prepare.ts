import {
  defaultsOf,
  fieldIn,
  isMinorUnits,
  type FieldDefinition,
  type Fields,
  type SiteDefinition,
} from "@repo/definition";
import {
  fallbackOf,
  forDeveloper,
  keyOf,
  problemsIn,
  scopeChanges,
  shapeProblems,
  textIndex,
} from "@repo/fields";
import {
  Call,
  Database,
  loadRelease,
  Refusal,
  releaseIdentity,
  rowsOf,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { readWhere } from "../conditions/tests.ts";
import { visible } from "../reading/rows.ts";
import { openCollections, readPlaces, type SiteCollections } from "./collections.ts";
import { indexesOf } from "./indexes.ts";
import {
  assignment,
  columnTypeOf,
  isContent,
  maxColumns,
  storedValue,
  tableColumns,
  tableOf,
  tablesOf,
  type Collection,
  type StoredField,
  newToken,
} from "./layout.ts";
import { watchMembership } from "./membership.ts";
import { childrenOf, isNestedKey, storageKeys } from "./paths.ts";
import { checksFor, refuseBrokenPromises, refuseObstacles } from "./saved-entries.ts";
import {
  beginChecking,
  scan,
  finishChecking,
  checkActivationChanges,
  stopChecking,
} from "./shape-progress.ts";
import { shapeTriggers } from "./tables.ts";
import { identifier } from "./text.ts";

const readNames = rowsOf(Schema.Struct({ name: Schema.String }));

const layout = Effect.gen(function* () {
  const { sql } = yield* Database;
  const known = yield* readPlaces;
  const tables = new Set(
    (yield* readNames(sql`SELECT name FROM sqlite_schema WHERE type = 'table'`)).map(
      ({ name }) => name,
    ),
  );

  return { known, tables, live: yield* releaseIdentity("live") };
});

const readAffected = rowsOf(
  Schema.Struct({ total: Schema.Int, missing: Schema.Int, moved: Schema.Int }),
);

/** Count only changed bindings. The reference may already exist in a column or in more. */
export const scopeCounts = Effect.fn("data.scopeCounts")(
  function* (live: SiteDefinition | undefined, next: SiteDefinition) {
    const changes = scopeChanges(live, next);
    if (!changes.length) return [];
    const { sql } = yield* Database;
    const { known, tables } = yield* layout;
    const open = (site: SiteDefinition) =>
      openCollections(site, (table, key) => known.get(`${table} ${key}`) ?? "nowhere");
    const before = live && open(live);
    const after = open(next);
    const result = [];
    for (const change of changes) {
      const name = change.kind === "removed" ? change.before.collection : change.after.collection;
      const old = before?.get(name)?.staffScope;
      const scope = after.get(name)?.staffScope;
      const table = tableOf(name, { made: "records" });
      const target = scope && after.get(scope.directory);
      const destination =
        scope && target && tables.has(target.table)
          ? sql`LEFT JOIN ${sql(target.table)} d ON d.id = ${sql.literal(storedValue(scope, "e"))}
            AND ${sql.literal(visible(target, "d"))}`
          : undefined;
      const missing = destination ? "d.id IS NULL" : scope ? "1" : "0";
      let moved = "0";
      if (old && scope && destination)
        moved =
          old.directory === scope.directory
            ? `d.id <> ${storedValue(old, "e")}`
            : "d.id IS NOT NULL";
      const [counts] = tables.has(table)
        ? yield* readAffected(sql`SELECT count(*) AS total,
            count(*) FILTER (WHERE ${sql.literal(missing)}) AS missing,
            count(*) FILTER (WHERE ${sql.literal(moved)}) AS moved
            FROM ${sql(table)} e ${destination ?? sql``} WHERE e.deleted_at IS NULL`)
        : [];
      result.push({ change, ...(counts ?? { total: 0, missing: 0, moved: 0 }) });
    }
    return result;
  },
  Effect.catchTag("SqlError", Effect.die),
);

export const scopeRemarks = Effect.fnUntraced(function* (
  live: SiteDefinition,
  next: SiteDefinition,
) {
  const counts = yield* scopeCounts(live, next);
  return counts.map(({ change, total, missing, moved }) => {
    const affected = total === 1 ? "1 record" : `${total} records`;
    if (change.kind === "removed") {
      const name = change.before.collection;
      return change.retired
        ? `Retiring ${name} would end its staff restriction on ${affected}.`
        : `Removing staffScope from ${name} would return ${affected} to site-wide roles.`;
    }
    const { collection, directory } = change.after;
    const field = next.collections[collection]?.staffScope;
    const replacement =
      change.kind === "changed"
        ? ` This replaces ${live.collections[collection]?.staffScope} through ${change.before.directory}. ${moved} would change destination.`
        : "";
    return `${collection}.${field} would determine staff access through ${directory} for ${affected}.${replacement} ${missing} ${missing === 1 ? "lacks" : "lack"} a live destination.`;
  });
});

const planFor = Effect.fnUntraced(function* (next: SiteDefinition) {
  const base = yield* layout;
  const { known, tables, live } = base;
  // A Runtime that cannot read the live definition must still let its replacement check every field.
  const previous =
    live &&
    (yield* Effect.catchDefect(loadRelease(live.number), (error) =>
      Schema.isSchemaError(error) ? Effect.undefined : Effect.die(error),
    ));
  const before = previous?.definition;
  const current = openCollections(next, (table, key) => known.get(`${table} ${key}`) ?? "nowhere");
  const checks = checksFor(before, next, current, known, tables);
  return { base, current, checks, before };
});

type Plan = Effect.Success<ReturnType<typeof planFor>>;

const checkDefinition = Effect.fnUntraced(function* (plan: Plan, next: SiteDefinition) {
  const isLive = Equal.equals(plan.before, next);
  for (const collection of plan.current.values()) {
    yield* checkFilters(collection);
    if (isLive) continue;
    const problems = invalidDefaults(collection.name, collection.definition.fields);
    if (problems.length)
      return yield* new Refusal({ code: "invalid", message: problems.join("\n") });
  }
});

type Stage<R> = "prepare" | { number: number; activate: Effect.Effect<void, Refusal, R> | null };

const check = Effect.fnUntraced(
  function* <R = never>(next: SiteDefinition, stage: Stage<R>) {
    const finish = Effect.fnUntraced(function* (
      plan: Plan,
      progress?: Effect.Success<ReturnType<typeof beginChecking>>,
    ) {
      if (progress && !Equal.equals(plan.base, yield* layout))
        return yield* new Refusal({
          code: "invalid",
          message:
            "The live release or its tables changed during release checks. Try this release again.",
        });
      if (stage === "prepare") return yield* fit(next, plan);
      const target = yield* releaseIdentity(stage.number);
      if (!target || !Equal.equals(next, (yield* loadRelease(stage.number)).definition))
        return yield* new Refusal({
          code: "invalid",
          message: "The release changed. Prepare it again.",
        });
      if (stage.activate) {
        yield* stage.activate;
        // These writes belong to the switch itself. They cannot be exposed between pages.
        if (progress) yield* checkActivationChanges(progress);
        yield* stopChecking;
      }
      yield* refuseObstacles(plan.checks.obstacles);
    });
    const started = yield* transaction(
      Effect.gen(function* () {
        const plan = yield* planFor(next);
        if (stage === "prepare") yield* checkDefinition(plan, next);
        if (!plan.checks.shapes.length) {
          yield* finish(plan);
          return;
        }
        const progress = yield* beginChecking(
          plan.base.live,
          next,
          plan.checks.shapes,
          plan.current,
          plan.base.tables,
        );
        return { plan, progress };
      }),
    );
    if (!started) return;
    yield* scan(started.progress);
    yield* finishChecking(started.progress, finish(started.plan, started.progress));
  },
  Effect.catchTag("SqlError", Effect.die),
);

/** Check the definition before adding tables or columns while the live release goes on. */
export const prepare = (next: SiteDefinition) =>
  check(next, "prepare").pipe(Effect.withSpan("data.prepare"));

/** A probe leaves the check open. The switch consumes it with the live pointer and jobs. */
export const checkReleaseData = Effect.fnUntraced(function* <R = never>(
  activate: Effect.Effect<void, Refusal, R> | null,
) {
  const { number, definition } = (yield* Call).release;
  yield* check(definition, { number, activate });
});

const fit = Effect.fnUntraced(function* (next: SiteDefinition, { base, current, checks }: Plan) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const { known, tables } = base;
  yield* refuseBrokenPromises(checks);
  const added = placesFor(current, known);
  const wanted = openCollections(
    next,
    (table, key) => known.get(`${table} ${key}`) ?? added.get(`${table} ${key}`) ?? "nowhere",
  );
  const keys = tablesOf(wanted.values()).flatMap(storageKeys);
  const isKnown = ({ table }: Collection, { key }: StoredField) => known.has(`${table} ${key}`);

  yield* sql`INSERT INTO pakshi_columns (table_name, key, place, wanted_at)
    SELECT value ->> 0, value ->> 1, value ->> 2, ${now} FROM json_each(${JSON.stringify(keys)}) WHERE true
    ON CONFLICT(table_name, key) DO UPDATE SET wanted_at = excluded.wanted_at`;
  for (const collection of tablesOf(wanted.values())) {
    const { table, fields } = collection;
    const fresh = [...fields.values()].filter((field) => !isKnown(collection, field));
    const columns = fresh.flatMap(({ key, field, place }) =>
      place === "column" ? [`${identifier(key)} ${columnTypeOf(field)}`] : [],
    );
    const make = tables.has(table)
      ? columns.map((column) => `ALTER TABLE ${identifier(table)} ADD COLUMN ${column}`)
      : [createTable(collection, columns), ...textIndex(table), ...shapeTriggers(table)];
    // An approved copy has the link of its record.
    const links = fresh.filter(
      ({ field }) => field.kind === "privateLink" && !table.startsWith("approved_"),
    );
    for (const text of [
      ...make,
      ...links.flatMap((field) => fillLinks(collection, field)),
      ...indexesOf(collection).map((index) => index.sql),
    ])
      yield* sql.unsafe(text);
  }
  yield* watchMembership([...(checks.previous?.values() ?? []), ...wanted.values()], now);
});

/** The outgoing release may be the last definition that names a child inside a registered parent. */
export const rememberOutgoingPaths = Effect.fnUntraced(function* (before: SiteDefinition) {
  const collections = openCollections(before, () => "nowhere");
  const paths = tablesOf(collections.values())
    .flatMap(storageKeys)
    .filter(([, key]) => isNestedKey(key));
  if (!paths.length) return [];
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  return [
    sql<object>`INSERT INTO pakshi_columns (table_name, key, place, wanted_at)
    SELECT value ->> 0, value ->> 1, 'more', ${now} FROM json_each(${JSON.stringify(paths)}) WHERE true
    ON CONFLICT(table_name, key) DO NOTHING`,
  ];
});

/** A default is a new assignment, even if a saved value could keep an old choice. */
function invalidDefaults(parent: string, fields: Fields): string[] {
  return Object.entries(fields).flatMap(([name, field]) => {
    const path = `${parent}.${name}`;
    const problems = childrenOf(field).flatMap(([type, children]) =>
      invalidDefaults(type === null ? path : `${path}.${type}`, children),
    );
    if (!("default" in field) || field.default === undefined) return problems;
    const translated = defaultsOf(field);
    for (const language of translated ? Object.keys(translated) : [""]) {
      const why = wrongDefault(name, fieldIn(field, language));
      if (why) problems.push(`The default of ${path}${language && ` in ${language}`} ${why}`);
    }
    return problems;
  });
}

function wrongDefault(name: string, field: FieldDefinition) {
  if (
    field.kind === "number" &&
    field.decimals !== undefined &&
    (field.decimals < 0 || field.decimals > 100)
  )
    return "needs a precision between 0 and 100 decimal places.";
  if (field.kind === "select" && Boolean(field.many) !== Array.isArray(field.default))
    return field.many ? "needs a list of choices." : "needs a single choice.";
  if ((field.kind === "amount" || field.kind === "money") && field.default) {
    const [units, currency] = field.default.$money;
    if (!isMinorUnits(units)) return "needs a valid amount.";
    if (field.kind === "money" && currency !== field.currency)
      return `must be in ${field.currency}.`;
  }
  const fields = { [name]: field };
  const stored = { [keyOf(name, field)]: fallbackOf(field) ?? null };
  const problem = problemsIn(fields, stored)[0] ?? shapeProblems(fields, stored)[0];
  return problem && forDeveloper(problem.reason);
}

/** The types can't see everything that a filter in the definition may get wrong. */
const checkFilters = Effect.fnUntraced(function* (collection: Collection) {
  const { capacity = [], showIf = {}, todo = {} } = collection.definition;
  const all = [...capacity.map(({ where = {} }) => where), ...Object.values(showIf), todo];
  for (const where of all) yield* Effect.fromResult(readWhere(collection, where));
});

/** A new value gets a column as long as its table has room. */
function placesFor(collections: SiteCollections, known: ReadonlyMap<string, StoredField["place"]>) {
  const added = new Map<string, "column" | "more">();
  for (const { table, fields, definition } of collections.values()) {
    let columns = tableColumns(definition).length;
    for (const [name, place] of known)
      if (name.startsWith(`${table} `) && place === "column") columns += 1;
    for (const { key, field } of fields.values()) {
      if (columnTypeOf(field) === null || known.has(`${table} ${key}`)) continue;
      added.set(`${table} ${key}`, columns < maxColumns ? "column" : "more");
      columns += 1;
    }
  }
  return added;
}

const createTable = ({ table, definition }: Collection, columns: readonly string[]) => {
  const all = [...tableColumns(definition), ...columns];
  if (isContent(definition)) all.push("PRIMARY KEY (id, language)");
  else
    all.push(
      "CHECK ((held_until IS NULL) = (held_by IS NULL))",
      "CHECK (held_until IS NULL OR payment_id IS NOT NULL)",
    );
  return `CREATE TABLE IF NOT EXISTS ${identifier(table)} (${all.join(", ")}) STRICT`;
};

/**
 * Gives a private link to the records that are there already, and to those that the live release
 * goes on saving. It doesn't know the field.
 */
function fillLinks({ table }: Collection, link: StoredField) {
  const token = assignment(link, newToken);
  return [
    `UPDATE ${identifier(table)} SET ${token} WHERE ${storedValue(link, identifier(table))} IS NULL`,
    `CREATE TRIGGER ${identifier(`${table} ${link.key}`)} AFTER INSERT ON ${identifier(table)}
      WHEN ${storedValue(link, "NEW")} IS NULL
      BEGIN UPDATE ${identifier(table)} SET ${token} WHERE id = NEW.id; END`,
  ];
}
