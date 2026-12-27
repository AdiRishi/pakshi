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
    const remaining = field.optional
      ? "nullif(json_group_array(value), '[]')"
      : "json_group_array(value)";
    const without = (ids: string) =>
      field.many
        ? `json_set(fields, ${path},
            json((SELECT ${remaining} FROM ${each} WHERE value NOT IN ${ids})))`
        : `json_remove(fields, ${path})`;
    return [
      {
        field: name,
        label: labelOf(name, field),
        to: field.to,
        whenDeleted: field.whenDeleted === "clear" ? "clear" : "refuse",
        find: (ids) => `SELECT 1 FROM accounts WHERE ${isPointing(ids)}`,
        clear: (ids, now) =>
          `UPDATE accounts SET fields = ${without(ids)}, updated_at = '${timeText(now)}',
            version = version + 1
            WHERE ${isPointing(ids)}`,
      },
    ];
  });

/**
 * Selects each `account_id` with the record that it points at, as `through` and `holder`. All fields
 * share one part of the query, because Cloudflare's SQLite takes no more than five in a `UNION`.
 * `null` if no field points at anything.
 */
export function everyPointing(definition: SiteDefinition): string | null {
  const places = Object.entries(accountFields(definition)).flatMap(([name, field]) =>
    field.kind === "reference" ? [[`$."${keyOf(name, field)}"`, field.to] as const] : [],
  );
  if (!places.length) return null;
  places.sort(([a], [b]) => a.localeCompare(b));
  const path = "place.value ->> 0";
  return `SELECT accounts.id AS account_id, place.value ->> 1 AS through, one.value AS holder
    FROM accounts CROSS JOIN json_each('${JSON.stringify(places)}') place
      CROSS JOIN json_each(iif(json_type(accounts.fields, ${path}) = 'array',
        accounts.fields -> (${path}), json_array(accounts.fields ->> (${path})))) one`;
}
