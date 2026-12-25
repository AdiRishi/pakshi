import { Database, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { rememberPlace } from "../capacity/guards.ts";
import { capacitiesOf } from "../capacity/rules.ts";
import type { Condition } from "../reading/scope.ts";
import { refuseIf } from "../refusals.ts";
import type { SiteCollections } from "../schema/collections.ts";
import { identifier, literal } from "../schema/text.ts";
import { AfterDeleting } from "./after-deleting.ts";
import type { Change, Target } from "./changes.ts";
import { cascade, remove } from "./deleting.ts";
import { deletingRules, savingRules, type Rule } from "./rules.ts";
import {
  held,
  insertRecord,
  keepRecord,
  targeted,
  updateRecord,
  type Bound,
  type Step,
} from "./saving.ts";

/**
 * Turns changes into the statements of one batch. In this order: holds that ran out go, the places
 * that the records had are noted, the changes are made, and then everything is checked as it is at
 * the end. So two people can exchange their places, and the last guard sees what others saved.
 */
export const statementsFor = Effect.fnUntraced(function* (
  collections: SiteCollections,
  changes: readonly Change[],
  now: number,
) {
  const { sql } = yield* Database;
  const refuse = yield* refuseIf;
  const run = (text: string, values: readonly Bound[] = []) => sql.unsafe<object>(text, values);
  const step = ({ text, values }: Step) => run(text, values);
  const touched = new Set(changes.map(({ collection }) => collection));

  const expire = [...touched].map(({ table }) =>
    run(
      `UPDATE ${identifier(table)} SET deleted_at = ? WHERE held_until <= ? AND deleted_at IS NULL`,
      [now, now],
    ),
  );
  const remember = changes.flatMap((change) => {
    if (change.change === "create") return [];
    const { text, values } =
      change.change === "keep"
        ? held({ where: { text: "e.id = ?", values: [change.id] }, account: null })
        : change.change === "release"
          ? held(change.target)
          : targeted(change.target);
    return capacitiesOf(collections, change.collection).map((capacity) =>
      run(rememberPlace(capacity, text), values),
    );
  });

  const deleted = new Set<string>();
  const added = new Map<string, Set<string>>();
  const make = (change: Change): readonly Statement<object>[] => {
    const { collection } = change;
    const { name, table } = collection;
    const place = identifier(table);
    const mustExist = (target: Target, condition: Condition | null) => {
      const { text, values } = targeted(target);
      const missing = refuse(
        new Refusal({
          code: "not_found",
          message: `${name} has no record with this ID.`,
          collection: name,
        }),
        `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM ${place} e WHERE ${text})`,
        values,
      );
      if (!condition) return [missing];
      const changed = refuse(
        new Refusal({
          code: "condition",
          message: `The record in ${name} doesn't match the condition in if, so nothing was changed.`,
          fix: "Read it again, and decide again.",
          collection: name,
        }),
        `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM ${place} e WHERE ${text} AND ${condition.text})`,
        [...values, ...condition.values],
      );
      return [missing, changed];
    };

    switch (change.change) {
      case "create":
        return insertRecord(collection, change.record, null, now).map(step);
      case "update": {
        const { target, condition, edit } = change;
        for (const field of edit.add.keys())
          added.set(name, (added.get(name) ?? new Set()).add(field));
        return [
          ...mustExist(target, condition),
          ...updateRecord(collection, target, edit, now).map(step),
        ];
      }
      case "upsert": {
        const { target, record, edit } = change;
        return [
          ...updateRecord(collection, target, edit, now),
          ...insertRecord(collection, record, target, now),
        ].map(step);
      }
      case "delete": {
        const { target, condition, anyway } = change;
        if (!anyway) deleted.add(name);
        const { text, values } = targeted(target);
        return [
          ...(anyway ? [] : mustExist(target, condition)),
          run(
            `INSERT INTO pakshi_touched (collection, id, change)
              SELECT ${literal(name)}, e.id, 'deleted' FROM ${place} e WHERE ${text}`,
            values,
          ),
          ...remove(collection, now).map((one) => run(one)),
        ];
      }
      case "keep":
        return [
          ...keepRecord(collection, change, now).map(step),
          refuse(
            new Refusal({
              code: "not_found",
              message: `${name} no longer has a place for this record.`,
              collection: name,
            }),
            `SELECT 1 WHERE NOT EXISTS (
              SELECT 1 FROM ${place} e WHERE e.id = ? AND e.deleted_at IS NULL)`,
            [change.id],
          ),
        ];
      case "release": {
        const { text, values } = held(change.target);
        return [run(`UPDATE ${place} AS e SET deleted_at = ? WHERE ${text}`, [now, ...values])];
      }
    }
  };

  const made = changes.flatMap(make);
  const followed = cascade(
    collections,
    changes.flatMap(({ change, collection }) => (change === "delete" ? [collection.name] : [])),
    now,
  );
  const check = ({ refusal, broken }: Rule) => refuse(refusal, broken);
  const saves = changes.filter(({ change }) => change !== "delete" && change !== "release");
  return [
    ...expire,
    ...remember,
    ...made,
    ...followed.statements.map((text) => run(text)),
    ...(changes.some(({ change }) => change === "delete") ? yield* yield* AfterDeleting : []),
    ...[...new Set(saves.map(({ collection }) => collection))]
      .flatMap((collection) =>
        savingRules(collections, collection, added.get(collection.name) ?? new Set()),
      )
      .map(check),
    ...(deleted.size ? deletingRules(collections, followed).map(check) : []),
    run("DELETE FROM pakshi_touched"),
    run("DELETE FROM pakshi_places_before"),
  ] satisfies readonly Statement<object>[];
});
