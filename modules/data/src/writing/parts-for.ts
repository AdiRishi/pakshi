import { access } from "@repo/access/contract";
import { pointingOf } from "@repo/accounts";
import type { Stored } from "@repo/fields";
import { Files } from "@repo/files";
import { ask, Call, Database, forgetThings, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { withinCapacity } from "../capacity/guards.ts";
import { capacitiesOf } from "../capacity/rules.ts";
import { valueOf } from "../conditions/sql.ts";
import type { Condition } from "../reading/scope.ts";
import { refuseWithoutAccount } from "../refusals.ts";
import { type LeftApproved, leftApproved, type SiteCollections } from "../schema/collections.ts";
import { selectEmails } from "../schema/emails.ts";
import type { Collection } from "../schema/layout.ts";
import type { Change } from "./changes.ts";
import { checkTouched } from "./check-touched.ts";
import {
  cascade,
  deleteRecords,
  eraseRecords,
  erasedOf,
  expireHolds,
  releaseHold,
} from "./deleting.ts";
import { afterLosing, afterSaving, isModerated } from "./moderation.ts";
import { finish, refuseNeeded } from "./needed.ts";
import { type Part, toPart } from "./parts.ts";
import { followPeople } from "./people.ts";
import { checkReplacement } from "./replacement.ts";
import { deletingRules, referenceRules, savingRules } from "./rules.ts";
import { bringBackRecord, createRecord, keepRecord, updateRecord, upsertRecord } from "./saving.ts";
import { mustExist, targeted, type Step } from "./steps.ts";

export const partsFor = Effect.fnUntraced(function* (
  collections: SiteCollections,
  changes: readonly Change[],
  now: number,
  /** What somebody asked to delete, for the words of a refusal. */
  goes: "record" | "account" = "record",
) {
  const run = yield* toPart;
  const { sql } = yield* Database;
  const withoutAccount = yield* refuseWithoutAccount;

  const deletions = changes.filter((change) => change.change === "delete");
  const left: LeftApproved = deletions.length ? yield* leftApproved(collections) : new Map();
  const followed = cascade(
    collections,
    deletions.map(({ collection }) => collection.name),
    now,
    left,
  );
  const since = deletions.flatMap(({ unlessNeededSince }) => unlessNeededSince ?? []);
  const stoppable = deletions.filter(({ evenIfUsed }) => !evenIfUsed);
  const saved = collectionsOf(changes.filter(isSaving));
  const returning = collectionsOf(
    changes.filter(({ change }) => change === "bringBack" || change === "keep"),
  );
  const limits = saved.flatMap((collection) => {
    const rules = capacitiesOf(collections, collection);
    if (!rules.length) return [];
    const targets = changes
      .filter((change) => change.collection === collection)
      .map(capacityTarget);
    return rules.map((capacity) => ({ capacity, targets }));
  });
  const making = changes.flatMap((change): readonly Part[] => {
    switch (change.change) {
      case "create":
        return [...createRecord(change, now).map(run), ...change.files];
      case "update": {
        const { collection, target, condition, given, recheck, edit } = change;
        return [
          ...mustExist(collection, targeted(target), condition).map(run),
          { look: checkReplacement(collection, target, given, recheck) },
          ...updateRecord(collection, target, edit, now).map(run),
          ...change.files,
        ];
      }
      case "upsert":
        return [{ look: upsertRecord(change, now) }];
      case "delete":
        return deleteRecords(change, now, left).map(run);
      case "bringBack":
        return bringBackRecord(change, now).map(run);
      case "keep":
        return keepRecord(change, now).map(run);
      case "release":
        return releaseHold(change, now).map(run);
    }
  });
  const stopping =
    stoppable.length === deletions.length
      ? followed
      : cascade(
          collections,
          stoppable.map(({ collection }) => collection.name),
          now,
          left,
        );
  const people = followPeople((yield* Call).release.definition, {
    names: followed.names,
    stoppable: stopping.names,
    now,
  });
  const after: readonly Step[] = [
    ...saved.flatMap((collection) => referenceRules(collections, collection)),
    ...deletingRules(collections, stopping, goes),
    ...people.rules,
  ];
  const erase = Effect.gen(function* () {
    if (!deletions.some(({ forever }) => forever)) return [];
    const { sql } = yield* Database;
    const files = yield* Files;
    const erased = eraseRecords(collections, followed.names);
    const idsOf = (name: string) => sql.unsafe<object>(`SELECT id FROM ${erasedOf(name)}`);
    const uses = yield* Effect.forEach(erased, ({ collection: { name } }) =>
      files.erase(name, idsOf(name)),
    );
    const lines = yield* Effect.forEach(erased, ({ collection }) => {
      const { name } = collection;
      const addresses = sql.unsafe<object>(selectEmails(collection, erasedOf(name)));
      return forgetThings({ kind: "entry", collection: name, ids: idsOf(name), addresses });
    });
    return [
      ...erased.flatMap(({ steps }) => steps.map(run)),
      ...uses.flat(),
      ...lines.flat(),
      ...erased.map(({ last }) => run(last)),
      { look: forgetHeld(erased.map(({ collection }) => collection.name)) },
      run({ text: "DELETE FROM pakshi_erased" }),
    ];
  });
  const parts: readonly Part[] = [
    ...accountsIn(changes).map(({ id, kept }) =>
      withoutAccount(id, kept && sql.unsafe<object>(kept.text, [...kept.values])),
    ),
    ...collectionsOf(changes).map((collection) => run(expireHolds(collection, now))),
    ...withinCapacity(limits, [
      ...making,
      ...[...followed.steps, ...people.steps].map(run),
      ...[...followed.changed].map((collection) => ({ look: afterLosing(collection, now) })),
      ...(since.length ? [{ look: refuseNeeded(collections, Math.min(...since)) }] : []),
      ...saved.flatMap((collection) =>
        savingRules(collection, addedTo(collection, changes)).map(run),
      ),
    ]),
    ...after.map(run),
    {
      look: checkTouched({
        saved,
        beforeChecks: [
          ...saved
            .filter(isModerated)
            .map((collection) => ({ look: afterSaving(collection, now) })),
          ...(yield* erase),
        ],
        recheck: [...returning, ...followed.cleared],
        stoppable: stopping.names,
        goes,
      }),
    },
    { look: finish(collections, people.cleared) },
  ];
  return parts;
});

const readErased = rowsOf(Schema.Struct({ collection: Schema.String, id: Schema.String }));

/** What a family held goes with it. */
const forgetHeld = Effect.fnUntraced(function* (names: readonly string[]) {
  const pointed = new Set(pointingOf((yield* Call).release.definition).map(({ to }) => to));
  if (!names.some((name) => pointed.has(name))) return;
  const { sql } = yield* Database;
  const gone = yield* readErased(sql`SELECT collection, id FROM pakshi_erased`);
  for (const [collection, rows] of Map.groupBy(gone, (one) => one.collection))
    if (pointed.has(collection))
      yield* ask(access, "forget", { collection, ids: rows.map(({ id }) => id) });
});

const collectionsOf = (changes: readonly Change[]): readonly Collection[] => [
  ...new Set(changes.map(({ collection }) => collection)),
];

const isSaving = ({ change }: Change) => change !== "delete" && change !== "release";

/** The number fields of a collection that somebody adds to, whose limits only the database knows. */
const addedTo = (collection: Collection, changes: readonly Change[]) =>
  new Set(
    changes.flatMap((change) =>
      change.change === "update" && change.collection === collection
        ? [...change.edit.add.keys()]
        : [],
    ),
  );

interface Named {
  readonly id: string;
  /** Finds the record that is changed, if it names this account in the same field already. */
  readonly kept?: { readonly text: string; readonly values: readonly (string | number | null)[] };
}

/**
 * The owners of new records, and the people that a field names. A record that exists may go on
 * naming somebody whose account is gone, as long as nobody changes that field.
 */
const accountsIn = (changes: readonly Change[]): readonly Named[] =>
  changes.flatMap((change): Named[] => {
    const { collection } = change;
    const naming = [...collection.fields.values()].filter(({ field }) => field.kind === "account");
    const idsIn = (values: Stored) =>
      naming.flatMap(({ name, key }) => {
        const id = values[key];
        return Predicate.isString(id) ? [{ name, id }] : [];
      });
    const owner =
      "record" in change
        ? change.record.accountId
        : "edit" in change
          ? (change.edit.accountId ?? null)
          : null;
    const named = idsIn(
      "record" in change ? change.record.values : "edit" in change ? change.edit.values : {},
    );
    return [
      ...(owner === null ? [] : [{ id: owner }]),
      ...named.map(({ name, id }) => ({
        id,
        ...("edit" in change && {
          kept: {
            text: `SELECT 1 FROM ${collection.source} e
              WHERE ${change.target.where.text} AND ${valueOf(collection, name, "e")} = ?`,
            values: [...change.target.where.values, id],
          },
        }),
      })),
    ];
  });

function capacityTarget(change: Change): Condition {
  switch (change.change) {
    case "create":
      return { text: "e.id = ?", values: [change.record.id] };
    case "keep":
      return { text: "e.id = ?", values: [change.id] };
    case "upsert":
      return targeted(change.target);
    default:
      return change.target.where;
  }
}
