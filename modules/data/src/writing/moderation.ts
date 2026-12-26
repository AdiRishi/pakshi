import type { SiteDefinition } from "@repo/definition";
import { holdsMany, keyOf } from "@repo/fields";
import { Files } from "@repo/files";
import { Database } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Condition } from "../reading/scope.ts";
import { Collections, isForStaff, type SiteCollections } from "../schema/collections.ts";
import {
  approvedTableOf,
  type Collection,
  isContent,
  type StoredField,
  storedValue,
  tableColumns,
} from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import { namesFiles } from "./files.ts";
import type { Step } from "./steps.ts";

/** A collection whose records staff approve, with the table that everybody reads. */
export type Moderated = Collection & { readonly approved: Collection };

export const isModerated = (collection: Collection): collection is Moderated =>
  collection.approved !== undefined;

const pathIn = ({ key }: StoredField) => literal(`$."${key}"`);
/** The value of a field as the table has it, so that two rows can be compared and copied. */
const rawValue = (field: StoredField, alias: string) =>
  field.place === "column"
    ? `${alias}.${identifier(field.key)}`
    : `(${alias}.more -> ${pathIn(field)})`;
/** The same, with nothing for a list that is empty. Nobody would see a difference. */
const seenValue = (field: StoredField, alias: string) =>
  field.place !== "column" || holdsMany(field.field)
    ? `nullif(nullif(${rawValue(field, alias)}, 'null'), '[]')`
    : rawValue(field, alias);

/** SQLite takes few arguments and few levels, and a collection can have many fields. */
const balanced = (parts: readonly string[], operator: string): string => {
  const [only = "", ...others] = parts;
  if (!others.length) return only;
  const half = Math.ceil(parts.length / 2);
  return `(${balanced(parts.slice(0, half), operator)} ${operator} ${balanced(parts.slice(half), operator)})`;
};

/** The fields that change at once, and those that wait. A private link does neither. */
function divided({ definition: { moderated }, fields }: Collection) {
  const except = moderated instanceof Object ? moderated.except : [];
  const all = [...fields.values()].filter(({ field }) => field.kind !== "privateLink");
  // Neither staff nor everybody sees one that is private and hidden, so nobody has to read it first.
  const isAtOnce = ({ name, field }: StoredField) =>
    except.includes(name) || ("private" in field && field.private === true && !isForStaff(field));
  return {
    waiting: all.filter((one) => !isAtOnce(one)),
    atOnce: all.filter(isAtOnce),
  };
}

/** All that staff have to read of the row `m`, as one text. A field that is empty isn't in it. */
const wordsOf = (collection: Collection) =>
  balanced(
    [
      "''",
      ...divided(collection).waiting.map(
        (one) =>
          `iif(${seenValue(one, "m")} IS NULL, '', ${literal(`${one.key}=`)} || quote(${seenValue(one, "m")}) || ';')`,
      ),
    ],
    "||",
  );
/** Whether the latest version `m` says what the approved one `a` does. */
const isSame = (collection: Collection) =>
  balanced(
    [
      "1",
      ...divided(collection).waiting.map(
        (one) => `${seenValue(one, "m")} IS ${seenValue(one, "a")}`,
      ),
    ],
    "AND",
  );

const marksOf = ({ name }: Pick<Collection, "name">) => `collection = ${literal(name)}`;
const markedIn = (collection: Collection) =>
  `(SELECT id FROM pakshi_moderated WHERE ${marksOf(collection)})`;
const isThere = "m.deleted_at IS NULL AND m.held_until IS NULL";
/** Records whose latest version is another one than everybody reads, and that nothing says so about. */
const isUnmarked = (collection: Moderated) =>
  `m.id NOT IN ${markedIn(collection)} AND NOT EXISTS (SELECT 1 FROM ${identifier(collection.approved.table)} a
    WHERE a.id = m.id AND ${isSame(collection)})`;

/**
 * Lets these wait. One that waits already, or was sent back, stays as it is until somebody writes other
 * words. `which` is a condition on the row `m`.
 */
export const letWait = (collection: Moderated, which: string, now: number): Step => ({
  text: `INSERT INTO pakshi_moderated (collection, id, state, since, changed_at, version, words)
    SELECT ${literal(collection.name)}, m.id, 'waiting', ${now}, ${now}, lower(hex(randomblob(16))),
      ${wordsOf(collection)} FROM ${identifier(collection.table)} m WHERE ${isThere} AND ${which}
    ON CONFLICT (collection, id) DO UPDATE SET state = 'waiting', note = NULL,
      since = iif(state = 'waiting', since, excluded.since), changed_at = excluded.changed_at,
      version = excluded.version, words = excluded.words WHERE words IS NOT excluded.words`,
});

/** Lets go of what says again what staff have approved. */
const forgetSame = (collection: Moderated, ids: string): Step => ({
  text: `DELETE FROM pakshi_moderated WHERE ${marksOf(collection)} AND id IN ${ids}
    AND EXISTS (SELECT 1 FROM ${identifier(collection.table)} m, ${identifier(collection.approved.table)} a
      WHERE m.id = pakshi_moderated.id AND a.id = m.id AND ${isSame(collection)})`,
});

/**
 * After Pakshi itself changed what waits, such as when something it points at was deleted. A release that
 * shows other fields gives it a new version, because nobody has read those.
 */
export const readAgain = (
  collection: Moderated,
  release: { readonly at: number } | null = null,
): readonly Step[] => {
  const table = identifier(collection.table);
  return [
    {
      text: `UPDATE pakshi_moderated AS w SET words = n.words${
        release === null
          ? ""
          : `, changed_at = iif(w.words IS n.words, w.changed_at, ${release.at}),
          version = iif(w.words IS n.words, w.version, lower(hex(randomblob(16))))`
      } FROM (SELECT m.id, ${wordsOf(collection)} AS words FROM ${table} m
          WHERE m.id IN ${markedIn(collection)}) n
        WHERE w.${marksOf(collection)} AND w.id = n.id`,
    },
    forgetSame(collection, markedIn(collection)),
  ];
};

/** Sets these fields in the JSON of a row to what another row has. The others in it stay. */
const withFields = (more: string, fields: readonly StoredField[], from: string) =>
  Arr.chunksOf(
    fields.filter(({ place }) => place !== "column"),
    10,
  ).reduce(
    (before, some) =>
      `json_set(${before}, ${some
        .map((field) => `${pathIn(field)}, json(coalesce(${rawValue(field, from)}, 'null'))`)
        .join(", ")})`,
    more,
  );

const approvedPart = "approved";
/** Under which keys a collection can name files. */
const keysOfFiles = (fields: Iterable<StoredField>) =>
  [...fields].filter(namesFiles).map(({ key }) => key);

/**
 * Makes the latest version of these what everybody reads. `which` is a condition on the row `m`. It takes
 * only the fields of the live release, because nobody saw any other value that is still stored.
 */
export const approve = Effect.fnUntraced(function* (collection: Moderated, which: Condition) {
  const { name, table, definition, approved } = collection;
  const { sql } = yield* Database;
  const files = yield* Files;
  const [from, to] = [identifier(table), identifier(approved.table)];
  // The link is the key of the owner, and opens the latest version.
  const fields = [...collection.fields.values()].filter(
    ({ field }) => field.kind !== "privateLink",
  );
  const columns = [
    ...tableColumns(definition).map((column) => column.split(" ", 1)[0] ?? ""),
    ...fields.flatMap(({ key, place }) => (place === "column" ? [key] : [])),
  ].map(identifier);
  const more = identifier("more");
  const ids = `SELECT m.id FROM ${from} m WHERE ${isThere} AND ${which.text}`;
  const run = (text: string) => sql.unsafe<object>(text, [...which.values]);
  return [
    ...files.useAsPart(name, run(ids), { part: approvedPart, keys: keysOfFiles(fields) }),
    run(`INSERT INTO ${to} (${columns.join(", ")})
      SELECT ${columns
        .map((column) => (column === more ? withFields("'{}'", fields, "m") : `m.${column}`))
        .join(", ")} FROM ${from} m WHERE m.id IN (${ids})
      ON CONFLICT (id) DO UPDATE SET ${columns
        .filter((column) => column !== identifier("id"))
        .map((column) =>
          column === more
            ? `${more} = ${withFields(`${to}.${more}`, fields, "excluded")}`
            : `${column} = excluded.${column}`,
        )
        .join(", ")}`),
    run(`DELETE FROM pakshi_moderated WHERE ${marksOf(collection)} AND id IN (${ids})`),
  ];
});

/** Gives the approved versions the owner and the fields that change at once. `which` is a condition on `a`. */
function keepUp(collection: Moderated, which: string): Step {
  const { table, approved } = collection;
  const { atOnce } = divided(collection);
  const set = [
    "account_id = m.account_id",
    "payment_id = m.payment_id",
    ...atOnce.flatMap((field) =>
      field.place === "column" ? [`${identifier(field.key)} = ${rawValue(field, "m")}`] : [],
    ),
    ...(atOnce.some(({ place }) => place !== "column")
      ? [`more = ${withFields("a.more", atOnce, "m")}`]
      : []),
  ];
  return {
    text: `UPDATE ${identifier(approved.table)} AS a SET ${set.join(", ")}
      FROM ${identifier(table)} m WHERE m.id = a.id AND ${which}`,
  };
}

/**
 * What a change of a record means for everybody who reads it. Some fields change at once. The others
 * wait, unless they say again what staff have approved.
 */
export function afterSaving(collection: Moderated, now: number): readonly Step[] {
  const saved = `(SELECT id FROM pakshi_touched
    WHERE ${marksOf(collection)} AND change = 'saved')`;
  return [
    keepUp(collection, `a.id IN ${saved}`),
    letWait(collection, `m.id IN ${saved}`, now),
    forgetSame(collection, saved),
  ];
}

/** Takes these out of what everybody reads. A record that comes back waits again. */
export const withdraw = (name: string, approvedTable: string, ids: string): readonly Step[] => [
  // First, because `ids` can look into the other table.
  { text: `DELETE FROM pakshi_moderated WHERE ${marksOf({ name })} AND id IN ${ids}` },
  { text: `DELETE FROM ${identifier(approvedTable)} WHERE id IN ${ids}` },
];

/** Takes out the approved versions of what waits that point at something which is gone. */
const loseDead = (collections: SiteCollections, collection: Moderated): readonly Step[] =>
  [...collection.approved.fields.values()].flatMap((stored): readonly Step[] => {
    const { field } = stored;
    const target = field.kind === "reference" ? collections.get(field.to) : undefined;
    if (field.kind !== "reference" || !target) return [];
    const there = isContent(target.definition)
      ? `SELECT id FROM pakshi_entries WHERE ${marksOf(target)} AND deleted_at IS NULL`
      : `SELECT id FROM ${identifier(target.table)} WHERE deleted_at IS NULL`;
    const value = storedValue(stored, "e");
    const isDead = holdsMany(field)
      ? `EXISTS (SELECT 1 FROM json_each(${value}) one WHERE one.value NOT IN (${there}))`
      : `${value} IS NOT NULL AND ${value} NOT IN (${there})`;
    const table = identifier(collection.approved.table);
    return [
      {
        text: `DELETE FROM ${table} WHERE id IN (SELECT e.id FROM ${table} e
          WHERE e.id IN ${markedIn(collection)} AND ${isDead})`,
      },
    ];
  });

const run = Effect.map(
  Database,
  ({ sql }) =>
    ({ text, values = [] }: Step) =>
      sql.unsafe<object>(text, values),
);

/** For the release that adds `moderated`. What nobody had to approve until then counts as approved. */
const approveAll = Effect.fnUntraced(function* (
  collections: SiteCollections,
  collection: Moderated,
  now: number,
) {
  const table = identifier(collection.table);
  const gone = `(SELECT id FROM ${identifier(collection.approved.table)}
    EXCEPT SELECT id FROM ${table} WHERE deleted_at IS NULL AND held_until IS NULL)`;
  return [
    // Another release had it before, not long ago, and its marks are still there.
    ...[
      ...withdraw(collection.name, collection.approved.table, gone),
      letWait(collection, `m.id IN ${markedIn(collection)}`, now),
      keepUp(collection, "1"),
      ...loseDead(collections, collection),
      forgetSame(collection, markedIn(collection)),
    ].map(yield* run),
    ...(yield* approve(collection, { text: isUnmarked(collection), values: [] })),
  ];
});

/**
 * A file that changes at once is the same in both versions, and the latest one holds it. If the next
 * release doesn't treat the field in this way, the approved version has to hold it by itself.
 */
const holdFiles = Effect.fnUntraced(function* (site: SiteDefinition, before: SiteDefinition) {
  const { sql } = yield* Database;
  const files = yield* Files;
  return Object.entries(before.collections).flatMap(([name, { fields, moderated }]) => {
    const except = moderated instanceof Object ? moderated.except : [];
    const next = site.collections[name]?.moderated;
    if (JSON.stringify(next) === JSON.stringify(moderated)) return [];
    const keys = except.flatMap((one) => {
      const field = fields[one];
      const key = field && keyOf(one, field);
      return field && key !== undefined && namesFiles({ key, field }) ? [key] : [];
    });
    if (!keys.length) return [];
    const ids = sql.unsafe<object>(`SELECT id FROM ${identifier(approvedTableOf(name))}`);
    return files.useAsPart(name, ids, { part: approvedPart, keys });
  });
});

/**
 * For the switch to a release. Only the one that adds `moderated` approves anything. After that, what is
 * different waits. If the fields are the same as before, nothing can be.
 */
export const approveWhatWasThere = Effect.fnUntraced(function* (
  site: SiteDefinition,
  before: SiteDefinition | undefined,
) {
  const now = yield* Clock.currentTimeMillis;
  const collections = yield* Effect.orDie((yield* Collections).all);
  const step = yield* run;
  const statements = yield* Effect.forEach(
    [...collections.values()].filter(isModerated),
    Effect.fnUntraced(function* (collection) {
      const then = before?.collections[collection.name];
      if (!then?.moderated) return yield* approveAll(collections, collection, now);
      const next = site.collections[collection.name];
      const isAsBefore =
        JSON.stringify([then.fields, then.moderated]) ===
        JSON.stringify([next?.fields, next?.moderated]);
      return isAsBefore
        ? []
        : [
            keepUp(collection, "1"),
            ...readAgain(collection, { at: now }),
            letWait(collection, isUnmarked(collection), now),
          ].map(step);
    }),
  );
  return [...(before ? yield* holdFiles(site, before) : []), ...statements.flat()];
});

const twoDays = 2 * 86_400_000;
/**
 * For the night. The site before can still save something in the moment after another release has gone
 * live. If that one began to ask for approval, nobody would find the record any more.
 */
export const findLateComers = Effect.gen(function* () {
  const { batch } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const collections = yield* Effect.orDie((yield* Collections).all);
  const late = [...collections.values()]
    .filter(isModerated)
    .map((one) => letWait(one, `m.updated_at >= ${now - twoDays} AND ${isUnmarked(one)}`, now));
  yield* batch(late.map(yield* run)).pipe(Effect.catchTag("RuleBroken", Effect.die));
});
