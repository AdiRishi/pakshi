import {
  type FieldDefinition,
  type Fields,
  hasOwnWords,
  type SiteDefinition,
  wordsKeyOf,
} from "@repo/definition";
import { isNothingInSql, keyOf } from "@repo/fields";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { openCollections, readPlaces } from "./collections.ts";
import { contentsIn, type Objects } from "./contents.ts";
import { isContent, storedValue, type Collection, type StoredField } from "./layout.ts";
import { allOf, identifier, literal } from "./text.ts";

/** One place where a collection keeps its values. */
interface Source {
  readonly objects: Objects;
  readonly valueOf: (field: StoredField) => string;
}

/** Values that another release doesn't use, with a query for the IDs of the entries that have one. */
interface Unused {
  readonly place: string;
  readonly isInside: boolean;
  readonly ids: string;
}

const readCount = rowsOf(Schema.Struct({ entries: Schema.Int }));

/** Says which values of the live release the next one doesn't use, and how many entries have one. */
export const leavesBehind = Effect.fn("data.leavesBehind")(
  function* (live: SiteDefinition, next: SiteDefinition) {
    const { sql } = yield* Database;
    const places = yield* readPlaces;
    const open = (site: SiteDefinition) => [
      ...openCollections(site, (table, key) => places.get(`${table} ${key}`) ?? "nowhere").values(),
    ];
    const wanted = new Map(open(next).map((collection) => [collection.table, collection]));
    const unused = open(live).flatMap((collection) =>
      sourcesOf(collection).flatMap((source) =>
        unusedIn(source, collection, wanted.get(collection.table)),
      ),
    );
    const found = [...Map.groupBy(unused, ({ place }) => place).values()];
    const all = yield* Effect.forEach(
      found,
      Effect.fnUntraced(function* (places) {
        const ids = places.map((one) => one.ids).join(" UNION ALL ");
        const [counted] = yield* readCount(
          sql.unsafe(`SELECT count(DISTINCT id) AS entries FROM (${ids})`),
        );
        const [first] = places;
        return first && counted?.entries
          ? [{ place: first.place, isInside: first.isInside, entries: counted.entries }]
          : [];
      }),
    );
    return all.flat();
  },
  Effect.catchTag("SqlError", Effect.die),
);

/** Content is there twice: what visitors see, and the draft, which may never have been published. */
function sourcesOf({ name, table, definition }: Collection): readonly Source[] {
  const saved = (tests: readonly string[]): Source => ({
    objects: { source: `${identifier(table)} e`, item: "e.more", tests, depth: 0 },
    valueOf: (field) => storedValue(field, "e"),
  });
  if (!isContent(definition)) return [saved(["e.deleted_at IS NULL"])];
  const entries = `FROM pakshi_entries d`;
  const isThere = `d.collection = ${literal(name)} AND d.deleted_at IS NULL`;
  const drafts = `(SELECT d.id, d.draft -> '$.shared' AS more ${entries} WHERE ${isThere}
    UNION ALL SELECT d.id, l.value ${entries}, json_each(d.draft, '$.languages') l WHERE ${isThere}) e`;
  return [
    saved([]),
    {
      objects: { source: drafts, item: "e.more", tests: [], depth: 0 },
      valueOf: ({ key }) => `(e.more ->> ${literal(`$."${key}"`)})`,
    },
  ];
}

const idsIn = ({ source, tests }: Objects, ...more: readonly string[]) =>
  `SELECT e.id FROM ${source} WHERE ${allOf([...tests, ...more])}`;
const hasValue = (field: FieldDefinition, value: string) => `NOT ${isNothingInSql(field, value)}`;

function unusedIn(
  { objects, valueOf }: Source,
  { name, fields }: Collection,
  next: Collection | undefined,
): readonly Unused[] {
  if (!next) return [{ place: name, isInside: false, ids: idsIn(objects) }];
  const kept = new Map([...next.fields.values()].map(({ key, field }) => [key, field]));
  return [...fields.values()].flatMap((stored) => {
    const place = `${name}.${stored.name}`;
    const now = kept.get(stored.key);
    return now
      ? unusedInside(stored.field, now, { place, objects, key: stored.key })
      : [
          {
            place,
            isInside: false,
            ids: idsIn(objects, hasValue(stored.field, valueOf(stored))),
          },
        ];
  });
}

interface Within {
  readonly place: string;
  readonly objects: Objects;
  /** What the field is kept under in those objects. */
  readonly key: string;
}

/** The same for what is in the lists and texts that both releases have. */
function unusedInside(
  live: FieldDefinition,
  next: FieldDefinition,
  { place, objects, key }: Within,
): readonly Unused[] {
  // A draft keeps the words of each language beside what all of them share.
  const keys = hasOwnWords(live) ? [key, wordsKeyOf(key)] : [key];
  const contents = keys.flatMap((one) => contentsIn(live, objects, one));
  return contents.flatMap(({ type, fields, objects: inner }) => {
    const here = type === null ? place : `${place}.${type}`;
    const now = fieldsInside(next, type);
    if (!now) return [{ place: here, isInside: true, ids: idsIn(inner) }];
    const kept = new Map(Object.entries(now).map(([name, field]) => [keyOf(name, field), field]));
    return Object.entries(fields).flatMap(([name, field]): readonly Unused[] => {
      const own = { place: `${here}.${name}`, objects: inner, key: keyOf(name, field) };
      const stays = kept.get(own.key);
      if (stays) return unusedInside(field, stays, own);
      const value = `(${inner.item} ->> ${literal(`$."${own.key}"`)})`;
      return [{ place: own.place, isInside: true, ids: idsIn(inner, hasValue(field, value)) }];
    });
  });
}

function fieldsInside(field: FieldDefinition, type: string | null): Fields | undefined {
  if (field.kind === "list" || field.kind === "group") return field.fields;
  if (type === null) return undefined;
  if (field.kind === "blocks") return field.types[type];
  return field.kind === "richText" ? field.blocks?.[type] : undefined;
}
