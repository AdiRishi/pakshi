import { type Fields, labelOf } from "@repo/definition";
import { keyOf } from "@repo/fields";
import { Call, Database, keepThingsOf, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { readersOf } from "../reading/scope.ts";
import { Collections, leftApproved } from "../schema/collections.ts";
import { assignment, type Collection, newToken, isContent, tablesOf } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import type { Change } from "./changes.ts";
import { withdraw } from "./moderation.ts";
import { partsFor } from "./parts-for.ts";
import { carryOut, toPart } from "./parts.ts";
import { neededToSeeAll } from "./readers.ts";
import { accountRules } from "./rules.ts";

const isKept = ({ definition }: Collection) => definition.whenAccountDeleted === "keep";

/**
 * Deletes the records of a person. It refuses while a collection with `whenAccountDeleted: "refuse"`
 * has something of theirs, and while others still need what goes with one that has "refuseIfUsed".
 * The records of one with "keep" stay, and lose their owner. It is a part of the transaction in which
 * the account goes.
 */
export const eraseRecords = Effect.fnUntraced(function* ({
  account,
}: {
  readonly account: string;
}) {
  const collections = yield* (yield* Collections).all;
  const now = yield* Clock.currentTimeMillis;
  const run = yield* toPart;
  const target = { where: { text: "e.account_id = ?", values: [account] }, account: null };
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
  const changes = owned
    .filter((collection) => !isKept(collection))
    .map((collection): Change => ({
      change: "delete",
      collection,
      target,
      condition: null,
      mayBeGone: true,
      // A person can delete their account whatever points at it, unless the site says so.
      evenIfUsed: collection.definition.whenAccountDeleted !== "refuseIfUsed",
      forever: false,
    }));
  const deletions = yield* partsFor(collections, changes, now, "account");
  const { sql } = yield* Database;
  const theirs = yield* Effect.forEach(owned, ({ name, table }) =>
    keepThingsOf(account, {
      kind: "entry",
      collection: name,
      ids: sql`SELECT id FROM ${sql(table)} WHERE account_id = ${account}`,
    }),
  );
  yield* carryOut([...rules, ...theirs.flat(), ...left, ...others, ...deletions]);
  // Form messages follow their own retention period after the sender is gone.
  for (const { table, definition } of collections.values())
    if (definition.made === "form" && !definition.owned)
      yield* sql`UPDATE ${sql(table)} SET account_id = NULL WHERE account_id = ${account}`;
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

/** The keys include the field kind. The same key can occur in several items of a list. */
function accountKeys(fields: Fields): string[] {
  return Object.entries(fields).flatMap(([name, field]) => {
    switch (field.kind) {
      case "account":
        return [keyOf(name, field)];
      case "group":
      case "list":
        return accountKeys(field.fields);
      case "blocks":
        return Object.values(field.types).flatMap(accountKeys);
      case "richText":
        return Object.values(field.blocks ?? {}).flatMap(accountKeys);
      default:
        return [];
    }
  });
}

const readPaths = rowsOf(Schema.Struct({ row: Schema.Int, path: Schema.String }));

export const claimRecords = Effect.fnUntraced(function* ({
  account,
  person,
}: {
  readonly account: string;
  readonly person: string | null;
}) {
  if (!person) return;
  const { sql, batch } = yield* Database;
  const collections = yield* (yield* Collections).all;
  const changes = [
    sql`UPDATE pakshi_imported SET account_id = ${account} WHERE account_id = ${person}`,
  ];

  // A site's own JSON can contain arbitrary keys, even ones that look like account fields.
  const inJson = Effect.fnUntraced(function* (table: string, column: string, keys: string[]) {
    const paths = yield* readPaths(sql`SELECT e.rowid AS row, f.fullkey AS path
      FROM ${sql(table)} e, json_tree(e.${sql(column)}) f
      WHERE instr(e.${sql(column)}, ${person}) AND f.atom = ${person}
        AND f.key IN (SELECT value FROM json_each(${JSON.stringify(keys)}))
        AND f.path NOT LIKE '%:json"%'`);
    for (const { row, path } of paths)
      changes.push(sql`UPDATE ${sql(table)} SET ${sql(column)} = json_set(${sql(column)}, ${path}, ${account})
        WHERE rowid = ${row}`);
  });

  const drafts = new Set<string>();
  for (const { table, fields, definition } of tablesOf(collections.values())) {
    if (definition.owned)
      changes.push(
        sql`UPDATE ${sql(table)} SET account_id = ${account} WHERE account_id = ${person}`,
      );
    const keys = new Set<string>();
    for (const { name, key, field, place } of fields.values()) {
      if (place === "more") {
        for (const nested of accountKeys({ [name]: field })) keys.add(nested);
        continue;
      }
      if (field.kind !== "account") continue;
      if (isContent(definition)) drafts.add(key);
      changes.push(
        sql`UPDATE ${sql(table)} SET ${sql(key)} = ${account} WHERE ${sql(key)} = ${person}`,
      );
    }
    if (isContent(definition)) for (const key of keys) drafts.add(key);
    if (keys.size) yield* inJson(table, "more", [...keys]);
  }
  if (drafts.size) {
    for (const column of ["draft", "summary", "planned"])
      yield* inJson("pakshi_entries", column, [...drafts]);
    yield* inJson("pakshi_versions", "draft", [...drafts]);
    changes.push(sql`UPDATE pakshi_previews SET revision = '' WHERE instr(rows, ${person})`);
  }
  yield* batch(changes);
});
