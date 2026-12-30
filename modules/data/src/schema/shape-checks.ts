import {
  fieldsIn,
  isOptional,
  isTranslated,
  type FieldDefinition,
  type Fields,
} from "@repo/definition";
import { forDeveloper, keyOf, needsValue, shapeProblems, textOf, type Problem } from "@repo/fields";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { conditionOf } from "../conditions/sql.ts";
import { showIfOf } from "../conditions/tests.ts";
import { readSaved, storedIn } from "../reading/rows.ts";
import { pointsInto, referencesIn } from "../titles/references.ts";
import type { SiteCollections } from "./collections.ts";
import { collectionOf, isContent, type Collection } from "./layout.ts";
import { childrenOf, storageKeys, type NestedPath } from "./paths.ts";
import { checkReferences, deadReferences, type SavedReference } from "./pointable.ts";
import { identifier, literal } from "./text.ts";

const definedDefault = (field: FieldDefinition) => ("default" in field ? field.default : undefined);

/** A rename keeps its storage key. A removed block loses its renderer even if it had no fields. */
function sameShape(before: FieldDefinition, next: FieldDefinition): boolean {
  if (
    isOptional(before) !== isOptional(next) ||
    isTranslated(before) !== isTranslated(next) ||
    !Equal.equals(definedDefault(before), definedDefault(next))
  )
    return false;
  if (before.kind === "price" && next.kind === "price")
    return before.currencies.every((currency) => next.currencies.includes(currency));
  const prior = new Map(childrenOf(before));
  const children = childrenOf(next);
  if (prior.size !== children.length) return false;
  return children.every(([type, fields]) => {
    const previous = prior.get(type);
    if (!previous) return false;
    const byKey = new Map(
      Object.entries(previous).map(([name, field]) => [keyOf(name, field), field]),
    );
    return Object.entries(fields).every(([name, field]) => {
      const old = byKey.get(keyOf(name, field));
      return old && sameShape(old, field);
    });
  });
}

function visibility(collection: Collection, name: string) {
  const where = showIfOf(collection, name);
  return where && conditionOf(collection, where, "e");
}

export interface ShapeCheck {
  readonly collection: Collection;
  readonly fields: Fields;
  readonly languages: readonly string[];
  readonly onlyLanguage?: string;
  readonly resumesModeration?: boolean;
  readonly checkReference?: (to: string, path: NestedPath) => boolean;
}

/** A change inside a list needs the whole list, but never a neighbouring field or its history. */
export function shapeCheck(
  collection: Collection,
  prior: Collection | undefined,
  languages: readonly string[],
  addedLanguages: readonly string[],
  moved: ReadonlySet<string>,
): ShapeCheck[] {
  const content = isContent(collection.definition);
  const previous = new Map([...(prior?.fields.values() ?? [])].map((field) => [field.key, field]));
  const changedVisibility = new Set<string>();
  // A reference already in use can become a staff boundary without changing its shape.
  const scopeKey = collection.staffScope?.key;
  const changed = [...collection.fields.values()].filter(({ name, field, key, place }) => {
    if (key === scopeKey && key !== prior?.staffScope?.key) return true;
    if (field.kind === "slug" || field.kind === "privateLink") return false;
    // An optional scalar has no required value, children, renderer or target to check.
    if (
      isOptional(field) &&
      field.kind !== "reference" &&
      field.kind !== "richText" &&
      field.kind !== "blocks" &&
      field.kind !== "list" &&
      field.kind !== "group"
    )
      return false;
    if (place === "nowhere") return needsValue(field);
    const old = previous.get(key);
    if (!old || !prior) return true;
    if (visibility(collection, name) !== visibility(prior, old.name)) {
      changedVisibility.add(key);
      return true;
    }
    return (
      old.place !== place ||
      !sameShape(old.field, field) ||
      (moved.size > 0 && pointsInto({ [name]: field }, (to) => moved.has(to)))
    );
  });
  const added = content && prior ? addedLanguages : [];
  if (!changed.length && !added.length) return [];
  const fields = Object.fromEntries(changed.map(({ name, field }) => [name, field]));
  // An unchanged reference can outlive publication of its target.
  const known = new Set(prior && storageKeys(prior).map(([, key]) => key));
  const needed = new Set<string>();
  function include(name: string) {
    if (needed.has(name)) return;
    needed.add(name);
    for (const dependency of Object.keys(showIfOf(collection, name) ?? {})) include(dependency);
  }
  for (const { name } of changed) include(name);
  const selected = new Map([...collection.fields].filter(([name]) => needed.has(name)));
  const checks: ShapeCheck[] = [];
  const kept = languages.filter((language) => !added.includes(language));
  if (changed.length && (!content || kept.length))
    checks.push({
      collection: { ...collection, fields: selected },
      fields,
      checkReference: (to, path) =>
        path[0] === scopeKey ||
        moved.has(to) ||
        changedVisibility.has(path[0]) ||
        !known.has(path.length === 1 ? path[0] : JSON.stringify(path)),
      languages: content ? kept : [],
      resumesModeration: !prior && collectionOf(collection.table).isApproved,
    });
  for (const language of added)
    checks.push({
      collection,
      fields: collection.definition.fields,
      languages: [language],
      onlyLanguage: language,
    });
  return checks;
}

export const pageSize = 64;
const pageBytes = 512 * 1024;
const readSizes = rowsOf(Schema.Struct({ bytes: Schema.Int }));
export const Cursor = Schema.Struct({
  id: Schema.String,
  language: Schema.String,
  published: Schema.Int,
  limit: Schema.Int,
});
type Cursor = typeof Cursor.Type;

function projection(
  { collection, resumesModeration }: ShapeCheck,
  collections: SiteCollections,
  tables: ReadonlySet<string>,
) {
  const { fields, definition } = collection;
  const columns = [...fields.values()].flatMap(({ key, place }) =>
    place === "column" ? [identifier(key)] : [],
  );
  const keys = [...fields.values()].flatMap(({ key, place }) => (place === "more" ? [key] : []));
  // SQLite limits the number of arguments to a function. A wide change may need all of more.
  const more =
    keys.length > 40
      ? "more"
      : `json_object(${keys.map((key) => `${literal(key)}, more -> ${literal(`$."${key}"`)}`).join(", ")}) AS more`;
  const system = isContent(definition)
    ? ["id", "language", "published_at"]
    : ["id", "deleted_at", "held_until"];
  const sizes = [...system, ...columns, ...(keys.length ? ["more"] : [])];
  const select = [...system, ...columns, ...(keys.length ? [more] : [])];
  if (resumesModeration) {
    const dead = deadReferences(collections, collection, tables);
    const waiting = `EXISTS (SELECT 1 FROM pakshi_moderated m WHERE m.collection = ${literal(collection.name)} AND m.id = e.id)`;
    select.push(`(NOT ${waiting}${dead.length ? ` OR ${dead.join(" OR ")}` : ""}) AS replaced`);
  }
  return {
    select: select.join(", "),
    bytes: sizes.map((column) => `coalesce(octet_length(${column}), 0)`).join(" + "),
  };
}

/** Size the next page before the SQL client materializes it. One large row can go alone. */
const readNext = Effect.fnUntraced(function* (
  { collection, onlyLanguage }: ShapeCheck,
  { select, bytes }: ReturnType<typeof projection>,
  after: Cursor | undefined,
  ids: readonly string[] | undefined,
) {
  const { sql } = yield* Database;
  const content = isContent(collection.definition);
  const order = onlyLanguage ? "published_at, id" : content ? "id, language" : "id";
  let seek = sql``;
  if (ids) {
    if (content) {
      seek = sql`WHERE id = ${ids[0]}`;
      if (onlyLanguage) seek = sql`${seek} AND language = ${onlyLanguage}`;
      if (after) seek = sql`${seek} AND language > ${after.language}`;
    } else seek = sql`WHERE ${sql.in("id", ids)}`;
  } else if (onlyLanguage) {
    seek = sql`WHERE language = ${onlyLanguage}`;
    if (after) seek = sql`${seek} AND (published_at, id) > (${after.published}, ${after.id})`;
  } else if (after)
    seek = content
      ? sql`WHERE (id, language) > (${after.id}, ${after.language})`
      : sql`WHERE id > ${after.id}`;
  const source = sql`FROM ${sql(collection.table)} e ${seek} ORDER BY ${sql.literal(order)}`;
  const probe = after?.limit ?? pageSize;
  const sizes = yield* readSizes(
    sql`SELECT ${sql.literal(bytes)} AS bytes ${source} LIMIT ${probe}`,
  );
  let total = 0;
  let limit = 0;
  for (const { bytes } of sizes) {
    if (limit && total + bytes > pageBytes) break;
    total += bytes;
    limit++;
  }
  const rows = limit
    ? yield* readSaved(sql`SELECT ${sql.literal(select)} ${source} LIMIT ${limit}`)
    : [];
  const last = rows.at(-1);
  const next =
    last && (limit < sizes.length || sizes.length === probe)
      ? {
          id: textOf(last.id),
          language: textOf(last.language),
          published: Number(last.published_at ?? 0),
          // Avoid sizing the same large rows on every page. Grow back to a full page after small rows.
          limit: Math.min(pageSize, 2 * limit),
        }
      : undefined;
  return { rows, next };
});

interface Count {
  readonly problem: Problem;
  last: string;
  entries: number;
}

export function pagesOf(
  check: ShapeCheck,
  collections: SiteCollections,
  tables: ReadonlySet<string>,
) {
  const { collection, fields, languages } = check;
  const columns = projection(check, collections, tables);
  const counts = new Map<string, Count>();
  const translated = new Map(languages.map((language) => [language, fieldsIn(fields, language)]));
  const pointers = Object.entries(fields).filter(([name, field]) =>
    pointsInto({ [name]: field }, (to) => collections.has(to)),
  );
  const checkPage = Effect.fnUntraced(function* (
    after?: Cursor,
    ids?: readonly string[],
    activated = false,
  ) {
    const { rows, next } = yield* readNext(check, columns, after, ids);
    const references: SavedReference[] = [];
    for (const row of rows) {
      if (row.deleted_at != null || (!activated && row.replaced === 1)) continue;
      const active = row.language === undefined ? fields : translated.get(textOf(row.language));
      if (!active) continue;
      const id = textOf(row.id);
      const stored = storedIn(collection, row);
      for (const [name, field] of pointers)
        for (const ref of referencesIn({ [name]: field }, stored, check.checkReference))
          references.push({ ...ref, field: name, held: row.held_until != null });
      for (const problem of shapeProblems(active, stored, "definition")) {
        const key = `${problem.path} ${forDeveloper(problem.reason)}`;
        const count = counts.get(key);
        if (!count) counts.set(key, { problem, last: id, entries: 1 });
        else if (count.last !== id) {
          count.last = id;
          count.entries++;
        }
      }
    }
    if (references.length) yield* checkReferences(collection, references, collections, tables);
    return next;
  });
  const { name } = collection;
  const problems = () =>
    [...counts.values()].map(({ problem: { path, reason }, entries }) => {
      const howMany = entries === 1 ? "1 entry" : `${entries} entries`;
      return reason.is === "required"
        ? `${name}.${path} is required, but ${howMany} of ${name} ${entries === 1 ? "has" : "have"} no value for it. Fill it in first or make it optional.`
        : `${name}.${path} ${forDeveloper(reason)} Check ${howMany} of ${name}.`;
    });
  return { checkPage, problems, content: isContent(collection.definition) };
}
