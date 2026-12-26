import { access } from "@repo/access/contract";
import { pointingOf } from "@repo/accounts";
import type { Stored } from "@repo/fields";
import { Files } from "@repo/files";
import { ask, Call, Database, forgetThings, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { rememberPlace } from "../capacity/guards.ts";
import { capacitiesOf } from "../capacity/rules.ts";
import { valueOf } from "../conditions/sql.ts";
import type { Condition } from "../reading/scope.ts";
import { refuseWithoutAccount } from "../refusals.ts";
import { type LeftApproved, leftApproved, type SiteCollections } from "../schema/collections.ts";
import { selectEmails } from "../schema/emails.ts";
import type { Collection } from "../schema/layout.ts";
import type { Change } from "./changes.ts";
import {
  cascade,
  deleteRecords,
  eraseRecords,
  erasedOf,
  expireHolds,
  releaseHold,
} from "./deleting.ts";
import { refuseLostPrivate } from "./lost-private.ts";
import { afterLosing, afterSaving, isModerated } from "./moderation.ts";
import { finish, refuseNeeded } from "./needed.ts";
import { type Part, toPart } from "./parts.ts";
import { followPeople } from "./people.ts";
import { deletingRules, savingRules } from "./rules.ts";
import { bringBackRecord, createRecord, keepRecord, updateRecord, upsertRecord } from "./saving.ts";
import { held, targeted, type Step } from "./steps.ts";

/**
 * Turns changes into what a transaction does for them. In this order: holds that ran out go, the places
 * that the records had are noted, the changes are made, and then everything is checked as it is at
 * the end. So two people can exchange their places, and the last guard sees what others saved.
 */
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
  const before: readonly Step[] = [
    ...collectionsOf(changes).map((collection) => expireHolds(collection, now)),
    ...changes.flatMap((change) => rememberPlaces(collections, change)),
  ];
  const making = changes.flatMap((change): readonly Part[] => [
    ...("given" in change
      ? [{ look: refuseLostPrivate(change.collection, change.target, change.given) }]
      : []),
    ...stepsOf(change, now, left).map(run),
  ]);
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
    ...collectionsOf(changes.filter(isSaving)).flatMap((collection) =>
      savingRules(collections, collection, addedTo(collection, changes)),
    ),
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
    ...before.map(run),
    ...making,
    ...[...followed.steps, ...people.steps].map(run),
    ...[...followed.changed].map((collection) => ({ look: afterLosing(collection, now) })),
    ...(since.length ? [{ look: refuseNeeded(collections, Math.min(...since)) }] : []),
    ...after.map(run),
    ...collectionsOf(changes.filter(isSaving))
      .filter(isModerated)
      .map((collection) => ({ look: afterSaving(collection, now) })),
    ...(yield* erase),
    { look: finish(collections) },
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

function stepsOf(change: Change, now: number, left: LeftApproved): readonly Step[] {
  switch (change.change) {
    case "create":
      return createRecord(change, now);
    case "update":
      return updateRecord(change, now);
    case "upsert":
      return upsertRecord(change, now);
    case "delete":
      return deleteRecords(change, now, left);
    case "bringBack":
      return bringBackRecord(change, now);
    case "keep":
      return keepRecord(change, now);
    case "release":
      return releaseHold(change, now);
  }
}

/** Notes the places that a change can give up, so that nobody is refused what they had. */
function rememberPlaces(collections: SiteCollections, change: Change): readonly Step[] {
  const place = placeBefore(change);
  if (!place) return [];
  return capacitiesOf(collections, change.collection).map((capacity) => ({
    text: rememberPlace(capacity, place.text),
    values: place.values,
  }));
}

function placeBefore(change: Change): Condition | undefined {
  switch (change.change) {
    // Somebody held it under the same ID while they paid.
    case "create":
      return change.record.paymentId === null
        ? undefined
        : held({ where: { text: "e.id = ?", values: [change.record.id] }, account: null });
    case "bringBack":
      return undefined;
    case "keep":
      return held({ where: { text: "e.id = ?", values: [change.id] }, account: null });
    case "release":
      return held(change.target);
    default:
      return targeted(change.target);
  }
}
