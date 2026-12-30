import { Refusal, type Staff } from "@repo/module/runtime";

import { staffSelection, type Condition } from "../reading/scope.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { Target } from "./changes.ts";

export type Bound = string | number | null;

/** One statement of a batch. `values` belong to the question marks in `text`. */
export interface Step {
  readonly text: string;
  readonly values?: readonly Bound[];
  /** With this, it is a query that must find nothing, and the batch is refused if it does. */
  readonly refusal?: Refusal;
}

/** System fields keep their names. A renamed site field keeps its storage key. */
export const touchedKeys = ({ fields }: Collection, names: readonly string[]) =>
  names.map((name) => fields.get(name)?.key ?? name);

/** What the batch takes away, as a query for its IDs. */
export const deletedOf = (name: string) =>
  `(SELECT id FROM pakshi_touched WHERE collection = ${literal(name)} AND change = 'deleted')`;

export const isThere = ({ definition }: Collection, alias: string) =>
  isContent(definition) ? "1" : `${alias}.deleted_at IS NULL`;

export function staffTarget(collection: Collection, id: string, staff: Staff | null): Condition {
  const access = staffSelection(collection, "e", staff, "edit");
  return { text: `e.id = ? AND ${access.text}`, values: [id, ...access.values] };
}

/** The records that a target means, as rows of `e`, also deleted ones. Held ones are nobody's yet. */
export function everSaved({ where, account }: Target): Condition {
  const own = account === null ? "" : " AND e.account_id = ?";
  return {
    text: `${where.text} AND e.held_until IS NULL${own}`,
    values: account === null ? where.values : [...where.values, account],
  };
}
/** Those that are still there. */
export function targeted(target: Target): Condition {
  const { text, values } = everSaved(target);
  return { text: `${text} AND e.deleted_at IS NULL`, values };
}
/** Those that somebody is still paying for. */
export const held = ({ where }: Target): Condition => ({
  text: `${where.text} AND e.deleted_at IS NULL AND e.held_until IS NOT NULL`,
  values: where.values,
});

/** Those that were deleted. A hold that ran out looks the same, and was never a record. */
export const deleted = ({ where }: Target): Condition => ({
  text: `${where.text} AND e.deleted_at IS NOT NULL AND e.held_until IS NULL`,
  values: where.values,
});

/** Refuses the batch if there is no such record, or if it isn't as somebody expects. */
export function mustExist(
  { name, table }: Collection,
  { text, values }: Condition,
  condition: Condition | null,
): readonly Step[] {
  const there = `SELECT 1 FROM ${identifier(table)} e WHERE ${text}`;
  const missing: Step = {
    refusal: new Refusal({
      code: "not_found",
      message: `${name} has no record with this ID.`,
      says: forStaff.said("gone"),
      collection: name,
    }),
    text: `SELECT 1 WHERE NOT EXISTS (${there})`,
    values,
  };
  if (!condition) return [missing];
  const changed: Step = {
    refusal: new Refusal({
      code: "condition",
      message: `The record in ${name} doesn't match the condition in if, so nothing was changed.`,
      fix: "Read it again, and decide again.",
      collection: name,
    }),
    text: `SELECT 1 WHERE NOT EXISTS (${there} AND ${condition.text})`,
    values: [...values, ...condition.values],
  };
  return [missing, changed];
}
