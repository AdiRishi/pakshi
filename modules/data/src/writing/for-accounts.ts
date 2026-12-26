import type { Subject } from "@repo/accounts/contract";
import { labelOf } from "@repo/definition";
import { copyValues } from "@repo/fields";
import {
  Call,
  Database,
  keepThingsOf,
  readCopyRows,
  storedDefinitions,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { addressField } from "../forms/reply-values.ts";
import { readSaved, valuesIn } from "../reading/rows.ts";
import { readersOf } from "../reading/scope.ts";
import { Collections, leftApproved, openCollections, readPlaces } from "../schema/collections.ts";
import {
  assignment,
  type Collection,
  fieldsOf,
  describingFields,
  collectionOf,
  newToken,
  storedValue,
  tablesOf,
} from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import type { Change } from "./changes.ts";
import { withdraw } from "./moderation.ts";
import { partsFor } from "./parts-for.ts";
import { carryOut, toPart } from "./parts.ts";
import { neededToSeeAll } from "./readers.ts";
import { accountRules } from "./rules.ts";

/** A collection removed from the live site can still have data on a release that could go live again. */
const includingEarlier = Effect.gen(function* () {
  const all = new Map(yield* (yield* Collections).all);
  const places = yield* readPlaces;
  for (const definition of (yield* storedDefinitions).toReversed()) {
    const earlier = openCollections(
      definition,
      (table, key) => places.get(`${table} ${key}`) ?? "nowhere",
    );
    for (const [name, collection] of earlier) if (!all.has(name)) all.set(name, collection);
  }
  return all;
});

/** An owner takes precedence over anything typed in a form. Only the reply address identifies a sender. */
function belongingTo(collection: Collection, { account, addresses }: Subject) {
  if (collection.definition.owned) return { text: "e.account_id = ?", values: [account] };
  if (collection.definition.made !== "form" || !addresses.length) return null;
  const email =
    addressField(collection) ??
    describingFields(collection).find(
      ({ field }) => field.kind === "text" && field.format === "email",
    );
  if (!email) return null;
  return {
    text: `e.account_id IS NULL AND lower(${storedValue(email, "e")}) IN (SELECT value FROM json_each(?))`,
    values: [JSON.stringify(addresses)],
  };
}

export const copyRecords = Effect.fnUntraced(function* (who: Subject) {
  const { sql } = yield* Database;
  const collections = yield* includingEarlier;
  const copies = yield* Effect.forEach(
    tablesOf(collections.values()),
    Effect.fnUntraced(function* (collection) {
      const where = belongingTo(collection, who);
      if (!where) return [];
      const rows = yield* readSaved(
        sql.unsafe<object>(
          `SELECT e.* FROM ${identifier(collection.table)} e WHERE ${where.text}`,
          where.values,
        ),
      );
      if (!rows.length) return [];
      const { files, values } = yield* copyValues(
        fieldsOf(collection.definition),
        rows.map((row) => valuesIn(collection, row)),
        who.addresses,
      );
      const records = rows.map((row, index) => ({
        id: row["id"] ?? null,
        createdAt: row["created_at"] ?? null,
        updatedAt: row["updated_at"] ?? null,
        deletedAt: row["deleted_at"] ?? null,
        fields: values[index] ?? {},
      }));
      const approved = collectionOf(collection.table).isApproved;
      const notes =
        !approved && collection.definition.made === "form"
          ? yield* readCopyRows(sql`SELECT at, kind, collection, thing_id, text FROM pakshi_notes
            WHERE account_id IS NULL AND kind = 'entry' AND collection = ${collection.name}
              AND thing_id IN (SELECT value FROM json_each(${JSON.stringify(records.map(({ id }) => id))}))
            ORDER BY number`)
          : [];
      return [
        {
          name: collection.name,
          files,
          records,
          notes,
          approved,
        },
      ];
    }),
  );
  const parts = copies.flat();
  const recordsOf = (approved: boolean) =>
    Object.fromEntries(
      parts
        .filter((part) => part.approved === approved)
        .map(({ name, records }) => [name, records]),
    );
  return {
    data: { records: recordsOf(false), approved: recordsOf(true) },
    files: parts.flatMap(({ files }) => files),
    notes: parts.flatMap(({ notes }) => notes),
  };
});

const isKept = ({ definition }: Collection) => definition.whenAccountDeleted === "keep";

/**
 * Deletes the records of a person. It refuses while a collection with `whenAccountDeleted: "refuse"`
 * has something of theirs, and while others still need what goes with one that has "refuseIfUsed".
 * The records of one with "keep" stay, and lose their owner. It is a part of the transaction in which
 * the account goes.
 */
export const eraseRecords = Effect.fnUntraced(function* (who: Subject) {
  const { account } = who;
  const collections = yield* includingEarlier;
  const now = yield* Clock.currentTimeMillis;
  const run = yield* toPart;
  const owned = [...collections.values()].filter(({ definition }) => definition.owned);
  const rules = accountRules(owned, account).map(run);
  const left = tablesOf(owned.filter(isKept)).map(({ table }) =>
    run({
      text: `UPDATE ${identifier(table)} SET account_id = NULL, version = ?, updated_at = ?
        WHERE account_id = ?`,
      values: [crypto.randomUUID(), now, account],
    }),
  );
  const others = [...(yield* leftApproved(collections))].flatMap(([name, table]) => {
    const collection = collections.get(name);
    const theirs = `(SELECT id FROM ${identifier(table)} WHERE account_id = ${literal(account)})`;
    if (!collection || !isKept(collection)) return withdraw(name, table, theirs).map(run);
    return [
      run({
        text: `UPDATE ${identifier(table)} SET account_id = NULL WHERE account_id = ?`,
        values: [account],
      }),
    ];
  });
  const changes = [...collections.values()].flatMap((collection): Change[] => {
    const where = belongingTo(collection, who);
    if (!where || isKept(collection)) return [];
    return [
      {
        change: "delete",
        collection,
        target: { where, account: null },
        condition: null,
        mayBeGone: true,
        // A person can delete their account whatever points at it, unless the site says so.
        evenIfUsed: collection.definition.whenAccountDeleted !== "refuseIfUsed",
        forever: true,
      },
    ];
  });
  const deletions = yield* partsFor(collections, changes, now, "account");
  const { sql } = yield* Database;
  const theirs = yield* Effect.forEach(owned, ({ name, table }) =>
    keepThingsOf(account, {
      kind: "entry",
      collection: name,
      ids: sql`SELECT id FROM ${sql(table)} WHERE account_id = ${account}`,
    }),
  );
  // Unpaid holds have never been visible, so the ordinary permanent delete skips them.
  const holds = changes.map(({ collection }) =>
    run({
      text: `INSERT INTO pakshi_erased (collection, id) SELECT ?, id FROM ${identifier(collection.table)}
      WHERE account_id = ? AND held_until IS NOT NULL`,
      values: [collection.name, account],
    }),
  );
  yield* carryOut([...rules, ...theirs.flat(), ...left, ...others, ...holds, ...deletions]);
});

/**
 * Makes new private links for what belongs to a person, such as the one that stops letters. The old ones
 * are in emails that somebody else may read now. It is no change of the record, so nothing else moves.
 */
export const renewLinks = Effect.fnUntraced(function* ({ account }: { readonly account: string }) {
  const { sql, batch } = yield* Database;
  const collections = [...(yield* (yield* Collections).all).values()];
  yield* batch(
    collections
      .filter(({ definition }) => definition.owned)
      .flatMap(({ table, fields }) =>
        [...fields.values()]
          .filter(({ field }) => field.kind === "privateLink")
          .map((link) =>
            sql.unsafe<object>(
              `UPDATE ${identifier(table)} SET ${assignment(link, newToken)} WHERE account_id = ?`,
              [account],
            ),
          ),
      ),
  );
});

/**
 * The collections in which something belongs to a person, or in which they read something. A deleted
 * record counts too, because somebody can bring it back.
 */
export const recordsOpened = Effect.fnUntraced(function* ({
  account,
}: {
  readonly account: string;
}) {
  const { sql } = yield* Database;
  const { definition: site } = (yield* Call).release;
  const collections = [...(yield* (yield* Collections).all).values()];
  const found = yield* Effect.forEach(
    collections,
    Effect.fnUntraced(function* (collection) {
      const { name, table, definition } = collection;
      const people = readersOf(collection, "e");
      if (!people.length) return [];
      const [any] = yield* sql.unsafe<object>(
        `SELECT 1 FROM ${identifier(table)} e
          WHERE ${people.map((value) => `${value} = ?`).join(" OR ")} LIMIT 1`,
        people.map(() => account),
      );
      if (!any) return [];
      const label = labelOf(name, definition);
      return neededToSeeAll(site, collection).map((needs) => ({ needs, label }));
    }),
  );
  return found.flat();
});
