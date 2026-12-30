import type { Fields, SiteDefinition } from "@repo/definition";
import { addressesIn, asRead, holdsMany, namedFiles, type Stored, wordsAsRead } from "@repo/fields";
import { Database, isOneOf, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { readSaved, type SavedRow, valuesIn } from "../reading/rows.ts";
import { Collections, isForStaff, type SiteCollections } from "../schema/collections.ts";
import {
  type Collection,
  isContent,
  type StoredField,
  storedValue,
  tableColumns,
} from "../schema/layout.ts";
import { checkRows } from "../schema/saved-entries.ts";
import { identifier, literal } from "../schema/text.ts";
import { useFiles } from "./files.ts";
import { carryOut, toPart } from "./parts.ts";
import { referenceRules } from "./rules.ts";
import { divide } from "./saving.ts";
import type { Step } from "./steps.ts";

/** A collection whose records staff approve, with the table that everybody reads. */
export type Moderated = Collection & { readonly approved: Collection };

export const isModerated = (collection: Collection): collection is Moderated =>
  collection.approved !== undefined;

/**
 * The fields that change at once, and those that wait. Neither staff nor everybody sees one that is
 * private and hidden, so nobody has to read it first. A private link is the key of the owner, opens the
 * latest version, and does neither.
 */
function divided({ definition: { moderated }, fields }: Collection) {
  const except = moderated instanceof Object ? moderated.except : [];
  const all = [...fields.values()].filter(({ field }) => field.kind !== "privateLink");
  const isAtOnce = ({ name, field }: StoredField) =>
    except.includes(name) || ("private" in field && field.private === true && !isForStaff(field));
  const named = (some: readonly StoredField[]): Fields =>
    Object.fromEntries(some.map(({ name, field }) => [name, field]));
  return {
    waiting: named(all.filter((one) => !isAtOnce(one))),
    atOnce: named(all.filter(isAtOnce)),
  };
}

const marksOf = ({ name }: Pick<Collection, "name">) => `collection = ${literal(name)}`;
const markedIn = (collection: Collection) =>
  `(SELECT id FROM pakshi_moderated WHERE ${marksOf(collection)})`;
const isUnmarked = (collection: Collection) => `m.id NOT IN ${markedIn(collection)}`;

/** One record in both versions, with what is kept about what waits. */
interface Both {
  readonly id: string;
  readonly latest: SavedRow;
  readonly approved: SavedRow | undefined;
  readonly mark: SavedRow | undefined;
}

const pageSize = 500;
/** Does this to each record for which `which` holds, a condition on the row `m` and its approved `a`. */
const forEach = Effect.fnUntraced(function* <E, R>(
  collection: Moderated,
  which: string,
  work: (both: Both) => Effect.Effect<void, E, R>,
) {
  const { sql } = yield* Database;
  const [from, to] = [identifier(collection.table), identifier(collection.approved.table)];
  let last = "";
  for (;;) {
    const rows = yield* readSaved(
      sql.unsafe(
        `SELECT m.* FROM ${from} m LEFT JOIN ${to} a ON a.id = m.id
          WHERE m.id > ? AND m.deleted_at IS NULL AND m.held_until IS NULL AND ${which}
          ORDER BY m.id LIMIT ${pageSize}`,
        [last],
      ),
    );
    const ids = rows.map(({ id }) => String(id));
    const isAsked = isOneOf(sql, "id", ids);
    const approved = yield* readSaved(sql`SELECT * FROM ${sql(collection.approved.table)}
      WHERE ${isAsked}`);
    const marks = yield* readSaved(sql`SELECT * FROM pakshi_moderated
      WHERE collection = ${collection.name} AND ${isAsked}`);
    const [approvedBy, markBy] = [approved, marks].map(
      (some) => new Map(some.map((row) => [row.id, row])),
    );
    for (const latest of rows)
      yield* work({
        id: String(latest.id),
        latest,
        approved: approvedBy?.get(latest.id),
        mark: markBy?.get(latest.id),
      });
    last = ids.at(-1) ?? "";
    if (rows.length < pageSize) return;
  }
});

/** What to do with a record, for the live release and at this moment. */
const rulesFor = Effect.fnUntraced(function* (collection: Moderated, now: number) {
  const { sql } = yield* Database;
  const { name, definition } = collection;
  const { waiting, atOnce } = divided(collection);
  const system = tableColumns(definition).map((column) => column.split(" ", 1)[0] ?? "");
  const wordsOf = (row: SavedRow) => wordsAsRead(waiting, valuesIn(collection, row));

  /** Gives the approved version these fields of the latest one, and leaves everything else as it was. */
  const renew = Effect.fnUntraced(function* (
    { id, latest, approved, mark }: Both,
    fields: Fields,
    columns: readonly string[],
  ) {
    const before = approved && valuesIn(collection, approved);
    const values: Stored = asRead(fields, valuesIn(collection, latest), before);
    const known = divide(collection.fields.values(), values);
    const inColumns = new Set(known.columns.map(([key]) => key));
    const more = Object.fromEntries(Object.entries(values).filter(([key]) => !inColumns.has(key)));
    const row: SavedRow = {
      ...approved,
      ...Object.fromEntries(columns.map((column) => [column, latest[column] ?? null])),
      ...Object.fromEntries(known.columns),
      more: JSON.stringify(more),
      folded: known.folded,
    };
    if (approved && Object.entries(row).every(([column, value]) => approved[column] === value))
      return row;
    // Written over and not anew, because its place in the table decides between equal ones in a list.
    const over = Object.keys(row).map(
      (column) => `${identifier(column)} = excluded.${identifier(column)}`,
    );
    yield* sql`INSERT INTO ${sql(collection.approved.table)} ${sql.insert(row)}
      ON CONFLICT (id) DO UPDATE SET ${sql.literal(over.join(", "))}`;
    // One that was never here and has no file has nothing to hold and nothing to let go of.
    if (approved || mark || namedFiles(values).length || addressesIn(values).length)
      yield* Effect.all(yield* useFiles(collection, `${id}/approved`, values), { discard: true });
    return row;
  });

  const forget = ({ id }: Both) =>
    sql`DELETE FROM pakshi_moderated WHERE collection = ${name} AND id = ${id}`;

  return {
    wordsOf,
    forget,
    /** Makes the latest version what everybody reads. */
    approve: Effect.fnUntraced(function* (both: Both) {
      yield* renew(both, { ...waiting, ...atOnce }, system);
      if (both.mark) yield* forget(both);
    }),
    /** Gives the approved version its owner and the fields that change at once. */
    keepUp: Effect.fnUntraced(function* (both: Both) {
      if (!both.approved) return both;
      const approved = yield* renew(both, atOnce, ["account_id", "payment_id"]);
      return { ...both, approved };
    }),
    isSame: ({ latest, approved }: Both) =>
      approved !== undefined && wordsOf(latest) === wordsOf(approved),
    /**
     * Lets it wait. One that waits already, or was sent back, stays as it is until somebody writes
     * other words.
     */
    letWait: Effect.fnUntraced(function* ({ id, latest, mark }: Both) {
      const words = wordsOf(latest);
      if (mark?.words === words) return;
      const since = mark?.state === "waiting" ? (mark.since ?? now) : now;
      yield* sql`INSERT INTO pakshi_moderated ${sql.insert({
        collection: name,
        id,
        state: "waiting",
        since,
        changed_at: now,
        version: crypto.randomUUID(),
        words,
        note: null,
      })} ON CONFLICT(collection,id) DO UPDATE SET state=excluded.state,since=excluded.since,
        changed_at=excluded.changed_at,version=excluded.version,words=excluded.words,note=NULL`;
    }),
    /** Notes what it says by now, without letting it wait again. It is news to staff if they saw less. */
    readAgain: Effect.fnUntraced(function* ({ id, latest, mark }: Both, isNews: boolean) {
      const words = wordsOf(latest);
      if (!mark || mark.words === words) return;
      yield* sql`UPDATE pakshi_moderated SET words = ${words},
        version = ${isNews ? crypto.randomUUID() : (mark.version ?? "")},
        changed_at = ${isNews ? now : (mark.changed_at ?? now)}
        WHERE collection = ${name} AND id = ${id}`;
    }),
  };
});

/** Makes the latest version of these records what everybody reads. */
export const approve = Effect.fnUntraced(function* (collection: Moderated, ids: readonly string[]) {
  const rules = yield* rulesFor(collection, yield* Clock.currentTimeMillis);
  yield* forEach(
    collection,
    `m.id IN (SELECT value FROM json_each(${literal(JSON.stringify(ids))}))`,
    rules.approve,
  );
  // Approval copies only the fields the reviewer saw. The latest record can have more.
  const live = yield* Collections.liveForWrite;
  const collections = live?.collections ?? (yield* Collections.all);
  const approved = collections.get(collection.name)?.approved;
  if (!approved) return;
  yield* checkRows(approved, live, ids);
  const run = yield* toPart;
  yield* carryOut(referenceRules(collections, approved, ids).map(run));
});

/**
 * What a change of a record means for everybody who reads it. Some fields change at once. The others
 * wait, unless they say again what staff have approved.
 */
export const afterSaving = Effect.fnUntraced(function* (collection: Moderated, now: number) {
  const rules = yield* rulesFor(collection, now);
  // Clearing a reference assigns no fields for review. Only afterLosing handles it.
  const saved = `m.id IN (SELECT id FROM pakshi_touched
    WHERE ${marksOf(collection)} AND change = 'saved' AND fields <> '[]')`;
  yield* forEach(
    collection,
    saved,
    Effect.fnUntraced(function* (before) {
      const both = yield* rules.keepUp(before);
      yield* rules.isSame(both) ? rules.forget(both) : rules.letWait(both);
    }),
  );
});

/** After something was deleted that records here pointed at. */
export const afterLosing = Effect.fnUntraced(function* (collection: Moderated, now: number) {
  const rules = yield* rulesFor(collection, now);
  yield* forEach(collection, `m.id IN ${markedIn(collection)}`, (both) =>
    rules.isSame(both) ? rules.forget(both) : rules.readAgain(both, false),
  );
});

/** Takes these out of what everybody reads. A record that comes back waits again. */
export const withdraw = (name: string, approvedTable: string, ids: string): readonly Step[] => [
  // First, because `ids` can look into the other table.
  { text: `DELETE FROM pakshi_moderated WHERE ${marksOf({ name })} AND id IN ${ids}` },
  { text: `DELETE FROM ${identifier(approvedTable)} WHERE id IN ${ids}` },
];

/**
 * The same for approved versions alone, and the latest ones wait. `afterLosing` then notes what they
 * say. `which` selects their IDs.
 */
export const withdrawApproved = (
  collection: Moderated,
  which: string,
  now: number,
): readonly Step[] => [
  {
    text: `INSERT INTO pakshi_moderated (collection, id, state, since, changed_at, version, words)
      SELECT ${literal(collection.name)}, id, 'waiting', ${now}, ${now}, lower(hex(randomblob(16))), ''
      FROM ${which} WHERE true ON CONFLICT DO NOTHING`,
  },
  { text: `DELETE FROM ${identifier(collection.approved.table)} WHERE id IN ${which}` },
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

/** Records that are another row than their approved version. The same row always says the same. */
const isOtherRow = ({ fields }: Collection) => {
  const columns = [
    "more",
    ...[...fields.values()].flatMap(({ key, place, field }) =>
      place === "column" && field.kind !== "privateLink" ? [key] : [],
    ),
  ].map(identifier);
  return `(a.id, ${columns.map((one) => `a.${one}`).join(", ")}) IS NOT
    (m.id, ${columns.map((one) => `m.${one}`).join(", ")})`;
};

/** Also what waits, because somebody can have gone back to the approved words since. */
const isOtherRowOrMarked = (collection: Collection) =>
  `(${isOtherRow(collection)} OR m.id IN ${markedIn(collection)})`;

/** For the release that adds `moderated`. What nobody had to approve until then counts as approved. */
const approveAll = Effect.fnUntraced(function* (
  collections: SiteCollections,
  collection: Moderated,
  now: number,
) {
  const { sql } = yield* Database;
  const rules = yield* rulesFor(collection, now);
  const run = ({ text }: Step) => sql.unsafe<object>(text);
  const gone = `(SELECT id FROM ${identifier(collection.approved.table)}
    EXCEPT SELECT id FROM ${identifier(collection.table)}
      WHERE deleted_at IS NULL AND held_until IS NULL)`;
  // Another release had it before, not long ago, and its marks are still there.
  yield* Effect.forEach(
    [
      ...withdraw(collection.name, collection.approved.table, gone),
      ...loseDead(collections, collection),
    ],
    run,
  );
  yield* forEach(
    collection,
    isOtherRowOrMarked(collection),
    Effect.fnUntraced(function* (before) {
      const both = yield* rules.keepUp(before);
      if (rules.isSame(both)) return yield* rules.forget(both);
      return yield* both.mark ? rules.letWait(both) : rules.approve(both);
    }),
  );
});

/** For a release that shows other fields. It approves nothing, and what is different waits. */
const compareAll = Effect.fnUntraced(function* (collection: Moderated, now: number) {
  const rules = yield* rulesFor(collection, now);
  yield* forEach(
    collection,
    isOtherRowOrMarked(collection),
    Effect.fnUntraced(function* (before) {
      const both = yield* rules.keepUp(before);
      if (rules.isSame(both)) return yield* rules.forget(both);
      return yield* both.mark ? rules.readAgain(both, true) : rules.letWait(both);
    }),
  );
});

/**
 * For the switch to a release. Only the one that adds `moderated` approves anything. If the fields are
 * the same as before, nothing can be different.
 */
export const approveWhatWasThere = Effect.fnUntraced(function* (
  site: SiteDefinition,
  before: SiteDefinition | undefined,
) {
  const now = yield* Clock.currentTimeMillis;
  const collections = yield* Collections.all;
  for (const collection of [...collections.values()].filter(isModerated)) {
    const then = before?.collections[collection.name];
    const next = site.collections[collection.name];
    if (!then?.moderated) yield* approveAll(collections, collection, now);
    else if (
      JSON.stringify([then.fields, then.moderated]) !==
      JSON.stringify([next?.fields, next?.moderated])
    )
      yield* compareAll(collection, now);
  }
}, Effect.orDie);

const twoDays = 2 * 86_400_000;
/**
 * For the night. The site before can still save something in the moment after another release has gone
 * live. If that one began to ask for approval, nobody would find the record any more.
 */
export const findLateComers = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
  const collections = yield* Collections.all;
  for (const collection of [...collections.values()].filter(isModerated)) {
    const rules = yield* rulesFor(collection, now);
    yield* transaction(
      forEach(
        collection,
        `m.updated_at >= ${now - twoDays} AND ${isUnmarked(collection)}
          AND ${isOtherRow(collection)}`,
        (both) => (rules.isSame(both) ? Effect.void : rules.letWait(both)),
      ),
    );
  }
});
