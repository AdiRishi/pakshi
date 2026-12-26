import { labelOf, type SiteDefinition } from "@repo/definition";
import { keyOf } from "@repo/fields";

import { accountFields } from "../fields/kinds.ts";
import { timeText } from "../sessions/sessions.ts";

/** A field of a person that points at an entry, and what happens to it when the entry goes. */
export interface Pointing {
  readonly field: string;
  readonly label: string;
  readonly to: string;
  readonly whenDeleted: "refuse" | "clear";
  /** Finds whoever points at one of `ids`, which is a list or a query in SQL. */
  readonly find: (ids: string) => string;
  /** Selects each `account_id` with an `entry` that this person points at. */
  readonly pairs: string;
  /** Lets them point at none of these any more. */
  readonly clear: (ids: string, now: number) => string;
}

/** For the batch that deletes entries. `definition` has only names in it that the check allows. */
export const pointingOf = (definition: SiteDefinition): readonly Pointing[] =>
  Object.entries(accountFields(definition)).flatMap(([name, field]) => {
    if (field.kind !== "reference") return [];
    const path = `'$."${keyOf(name, field)}"'`;
    const each = `json_each(accounts.fields, ${path})`;
    const isPointing = (ids: string) =>
      field.many
        ? `EXISTS (SELECT 1 FROM ${each} WHERE value IN ${ids})`
        : `accounts.fields ->> ${path} IN ${ids}`;
    const without = (ids: string) =>
      field.many
        ? `json_set(fields, ${path},
            json((SELECT json_group_array(value) FROM ${each} WHERE value NOT IN ${ids})))`
        : `json_remove(fields, ${path})`;
    return [
      {
        field: name,
        label: labelOf(name, field),
        to: field.to,
        whenDeleted: field.whenDeleted === "clear" ? "clear" : "refuse",
        pairs: field.many
          ? `SELECT accounts.id AS account_id, value AS entry FROM accounts, ${each}`
          : `SELECT id AS account_id, fields ->> ${path} AS entry FROM accounts`,
        find: (ids) => `SELECT 1 FROM accounts WHERE ${isPointing(ids)}`,
        clear: (ids, now) =>
          `UPDATE accounts SET fields = ${without(ids)}, updated_at = '${timeText(now)}',
            version = version + 1
            WHERE ${isPointing(ids)}`,
      },
    ];
  });
