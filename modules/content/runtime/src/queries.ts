import type { D1Database } from "@cloudflare/workers-types";
import {
  Query,
  isScalar,
  type ContentConfig,
  type Entry,
  type Field,
  type Fields,
  type Page,
  type Value,
  type Values,
} from "@repo/content-contract";
import { isScalarValue, storageKey, titleField } from "@repo/fields";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { column, decodeValues, digest, table } from "./schema.js";
import { requireField, visibleValues } from "./values.js";

const decodeQuery = Schema.decodeUnknownSync(Query, { onExcessProperty: "error" });
const decodeCursor = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      scope: Schema.String,
      keys: Schema.Array(Schema.NullOr(Schema.Union([Schema.String, Schema.Finite]))),
    }),
  ),
);
type Bound = string | number | null;
type Bind = (value: Bound) => string;
type Order = { name: string; direction: "asc" | "desc" };
interface Row {
  id: string;
  locale: string;
  revision: string;
  data: string;
  [column: string]: Bound;
}

function visible(collection: string, locales: readonly string[]) {
  const source = table(collection);
  // A withdrawn translation shadows the default, just like a live translation.
  const selected =
    locales.length === 1
      ? "live.locale = ?1"
      : `(live.locale = ?1 OR
    (live.locale = ?2 AND NOT EXISTS (
      SELECT 1 FROM ${source} local WHERE local.id = live.id AND local.locale = ?1
    )))`;
  return `(SELECT * FROM ${source} live WHERE live.withdrawn = 0 AND ${selected})`;
}

const ranged = new Set<Field["type"]>(["text", "number", "integer", "money", "date", "datetime"]);

function scalar(field: Field, value: string | number | boolean) {
  if (!isScalarValue(field, value)) throw new Error("Invalid content filter");
  return Predicate.isBoolean(value) ? Number(value) : value;
}

function filters(
  collection: string,
  fields: Fields,
  locales: readonly string[],
  where: NonNullable<Query["where"]>,
  bind: Bind,
) {
  const clauses: string[] = [];
  for (const name of Object.keys(where).sort()) {
    const field = requireField(fields, name);
    const value = where[name];
    if (value === undefined) throw new Error("Undefined content filter");
    const key = storageKey(name, field);
    const col = "p." + column(key);
    if (field.type === "reference") {
      if (!Predicate.isString(value)) throw new Error("Expected a referenced entry ID");
      const id = bind(value);
      const target = visible(field.collection, locales);
      clauses.push(`EXISTS (SELECT 1 FROM ${target} ref WHERE ref.id = ${id})`);
      clauses.push(
        field.many
          ? `EXISTS (SELECT 1 FROM content_links l
        WHERE l.collection = ${bind(collection)} AND l.id = p.id AND l.locale = p.locale
          AND l.field = ${bind(key)} AND l.target = ${id})`
          : `${col} = ${id}`,
      );
    } else if (Predicate.isObject(value)) {
      if (!ranged.has(field.type)) throw new Error("Unsupported range filter");
      if (value.gte !== undefined) clauses.push(`${col} >= ${bind(scalar(field, value.gte))}`);
      if (value.lte !== undefined) clauses.push(`${col} <= ${bind(scalar(field, value.lte))}`);
    } else {
      clauses.push(`${col} = ${bind(scalar(field, value))}`);
    }
  }
  return clauses;
}

function ordering(fields: Fields, orderBy: Query["orderBy"]) {
  const order: Order[] = [];
  for (const [name, direction] of Object.entries(orderBy ?? {})) {
    const field = requireField(fields, name);
    if (field.type === "reference" || !isScalar(field)) throw new Error("Unsupported sort field");
    order.push({ name: column(storageKey(name, field)), direction });
  }
  order.push({ name: "id", direction: "asc" });
  return order;
}

function after(order: Order[], keys: readonly Bound[], bind: Bind) {
  if (keys.length !== order.length) throw new Error("Invalid page cursor");
  // SQLite orders nulls first in ascending order and last in descending order.
  return order.reduceRight((tail, { name, direction }, index) => {
    const col = "p." + name;
    const key = keys[index] ?? null;
    const value = bind(key);
    const next =
      direction === "asc"
        ? key === null
          ? `${col} IS NOT NULL`
          : `${col} > ${value}`
        : key === null
          ? "0"
          : `(${col} < ${value} OR ${col} IS NULL)`;
    return `(${next} OR (${col} IS ${value} AND ${tail}))`;
  }, "0");
}

function ids(value: Value | undefined) {
  if (Predicate.isString(value)) return [value];
  return Array.isArray(value) ? value.filter(Predicate.isString) : [];
}

export function publicQueries(db: D1Database, config: ContentConfig) {
  function fieldsOf(collection: string) {
    const definition = config.collections[collection];
    if (!definition || !Object.hasOwn(config.collections, collection))
      throw new Error("Unknown content collection");
    return definition.fields;
  }

  function entry(collection: string, row: Row): Entry {
    return {
      collection,
      id: row.id,
      locale: row.locale,
      revision: row.revision,
      data: visibleValues(fieldsOf(collection), decodeValues(row.data)),
    };
  }

  async function expand(
    collection: string,
    items: Entry[],
    locales: readonly string[],
    include: Query["include"],
  ): Promise<Entry[]> {
    if (!items.length) return [];
    const targets = new Map<string, { ids: Set<string>; expand: boolean }>();
    const refs = Object.entries(fieldsOf(collection)).flatMap(([name, field]) => {
      if (field.type !== "reference") return [];
      const group = targets.get(field.collection) ?? { ids: new Set<string>(), expand: false };
      for (const item of items) for (const id of ids(item.data[name])) group.ids.add(id);
      if (include?.[name]) group.expand = true;
      if (group.ids.size) targets.set(field.collection, group);
      return [{ name, field }];
    });
    if (!refs.length) return items;

    const included = new Map<string, Entry>();
    const visibleIds = new Set<string>();
    if (targets.size) {
      const groups = [...targets];
      const rows = await db.batch<Row>(
        groups.map(([target, group]) =>
          db
            .prepare(`SELECT ${group.expand ? "id, locale, revision, data" : "id"}
          FROM ${visible(target, locales)} WHERE id IN (SELECT value FROM json_each(?))`)
            .bind(...locales, JSON.stringify([...group.ids])),
        ),
      );
      for (const [index, [target, group]] of groups.entries()) {
        const result = rows[index]?.results ?? [];
        for (const row of result) visibleIds.add(row.id);
        if (group.expand) {
          const records = await expand(
            target,
            result.map((row) => entry(target, row)),
            locales,
            undefined,
          );
          for (const record of records) included.set(record.id, record);
        }
      }
    }

    return items.map((item) => {
      const data = { ...item.data };
      for (const { name, field } of refs) {
        const keys = ids(item.data[name]).filter((id) => visibleIds.has(id));
        delete data[name];
        data[name + (field.many ? "Ids" : "Id")] = field.many ? keys : (keys[0] ?? null);
        if (include?.[name]) {
          const records = keys.flatMap((id) => included.get(id) ?? []);
          data[name] = field.many ? records : (records[0] ?? null);
        }
      }
      return { ...item, data };
    });
  }

  function selectLocales(locale: string, fallback = false) {
    return fallback && locale !== config.defaultLocale ? [locale, config.defaultLocale] : [locale];
  }

  async function read(collection: string, input: Query, id?: string): Promise<Page> {
    const fields = fieldsOf(collection);
    const query = decodeQuery(input);
    const locale = query.locale ?? config.defaultLocale;
    if (!config.locales.includes(locale)) throw new Error("Unknown content locale");
    const locales = selectLocales(locale, query.fallback);
    const params: Bound[] = [...locales];
    const bind: Bind = (value) => "?" + params.push(value);
    const order = ordering(fields, query.orderBy);
    const clauses = filters(collection, fields, locales, query.where ?? {}, bind);
    for (const name of Object.keys(query.include ?? {})) {
      if (requireField(fields, name).type !== "reference")
        throw new Error("Can only include references");
    }
    if (id !== undefined) clauses.push(`p.id = ${bind(id)}`);
    const limit = id === undefined ? (query.limit ?? 25) : 1;
    const context = JSON.stringify([collection, locales, clauses, params, order]);
    let environment: string | null = null;
    async function scope(keys: readonly Bound[]) {
      environment ??= await db.prepare("SELECT id FROM content_environment").first<string>("id");
      return digest(JSON.stringify([environment, context, keys]));
    }

    if (query.cursor) {
      const cursor = decodeCursor(query.cursor);
      if (cursor.scope !== (await scope(cursor.keys)))
        throw new Error("Cursor does not match this content query");
      clauses.push(after(order, cursor.keys, bind));
    }
    const where = clauses.length ? "WHERE " + clauses.join(" AND ") : "";
    const sort = order.map(({ name, direction }) => `p.${name} ${direction}`).join(", ");
    const cols = order.map(({ name }) => "p." + name).join(", ");
    const { results } = await db
      .prepare(`SELECT p.locale, p.revision, p.data, ${cols}
      FROM ${visible(collection, locales)} p ${where} ORDER BY ${sort} LIMIT ?`)
      .bind(...params, limit + 1)
      .all<Row>();
    const last = results[limit - 1];
    let nextCursor = null;
    if (results.length > limit && last) {
      const keys = order.map(({ name }) => last[name] ?? null);
      nextCursor = JSON.stringify({ scope: await scope(keys), keys });
    }
    const entries = results.slice(0, limit).map((row) => entry(collection, row));
    return { items: await expand(collection, entries, locales, query.include), nextCursor };
  }

  return {
    known: async (collection: string, wanted: readonly string[]) => {
      const { results } = await db
        .prepare(`SELECT DISTINCT id FROM ${table(collection)}
          WHERE withdrawn = 0 AND id IN (SELECT value FROM json_each(?))`)
        .bind(JSON.stringify(wanted))
        .all<{ id: string }>();
      return results.map(({ id }) => id);
    },
    /** The published entries among these IDs, in the default language. */
    published: async (collection: string, wanted: readonly string[]) => {
      const locales = [config.defaultLocale];
      const { results } = await db
        .prepare(`SELECT id, locale, revision, data FROM ${visible(collection, locales)}
          WHERE id IN (SELECT value FROM json_each(?2))`)
        .bind(...locales, JSON.stringify(wanted))
        .all<Row>();
      const entries = results.map((row) => entry(collection, row));
      return expand(collection, entries, locales, undefined);
    },
    titles: async (
      collection: string,
      choice: { readonly ids: readonly string[] } | { readonly search: string },
    ) => {
      const fields = fieldsOf(collection);
      const name = titleField(fields);
      const field = name === undefined ? undefined : fields[name];
      const title = field && name ? `coalesce(${column(storageKey(name, field))}, '')` : "''";
      const [condition, value] =
        "ids" in choice
          ? ["id IN (SELECT value FROM json_each(?2))", JSON.stringify(choice.ids)]
          : [`instr(lower(${title}), lower(?2)) > 0`, choice.search];
      const locales = [config.defaultLocale];
      const { results } = await db
        .prepare(`SELECT id, ${title} AS title FROM ${visible(collection, locales)}
          WHERE ${condition} ORDER BY title, id LIMIT 50`)
        .bind(...locales, value)
        .all<{ id: string; title: string }>();
      return results;
    },
    list: (collection: string, query: Query) => read(collection, query),
    get: async (collection: string, id: string, query: Query) => {
      if (query.limit !== undefined || query.cursor || query.orderBy || query.where)
        throw new Error("A single entry accepts only locale, fallback and include");
      return (await read(collection, query, id)).items[0] ?? null;
    },
    previewEntry: async (
      collection: string,
      id: string,
      locale: string,
      revision: string,
      data: Values,
      fallback: boolean,
    ) => {
      const [record] = await expand(
        collection,
        [{ collection, id, locale, revision, data }],
        selectLocales(locale, fallback),
        undefined,
      );
      if (!record) throw new Error("Preview unavailable");
      return record;
    },
  };
}
