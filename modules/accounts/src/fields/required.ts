import type { SiteDefinition } from "@repo/definition";
import {
  inside,
  isNothing,
  isNothingInSql,
  keyOf,
  needsValue,
  problemAt,
  refuseProblems,
  storedOr,
  type Stored,
} from "@repo/fields";
import { Call, type Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { PersonRow } from "../people/rows.ts";
import { aboutFields, allOf, isAsked, personFields, type AccountFields } from "./kinds.ts";

const requiredFields = (fields: AccountFields) =>
  Object.entries(fields).filter(([, field]) => needsValue(field));

export const missingFields = (fields: AccountFields, stored: Stored): AccountFields =>
  Object.fromEntries(
    requiredFields(fields).filter(([name, field]) => isNothing(storedOr(name, field, stored))),
  );

export const missingDetails = (site: SiteDefinition, person: PersonRow) =>
  missingFields(personFields(site), allOf(person));

export const checkRequired = Effect.fnUntraced(function* (person: PersonRow, asksLater = false) {
  const missing = missingDetails((yield* Call).release.definition, person);
  yield* refuseProblems(
    "accounts",
    Object.entries(missing).flatMap(([name, field]) =>
      asksLater && isAsked(field) ? [] : [problemAt(inside([], name, field), { is: "required" })],
    ),
  );
});

export function requiredInSql(site: SiteDefinition, sql: Database["Service"]["sql"]) {
  const columns = aboutFields(site);
  return requiredFields(personFields(site)).map(([name, field]) => {
    const isColumn = Object.hasOwn(columns, name);
    const value = isColumn ? `nullif(accounts.${name}, '')` : "(accounts.fields ->> ?)";
    const missing = sql.unsafe(
      isNothingInSql(field, value),
      isColumn ? [] : [`$."${keyOf(name, field)}"`],
    );
    return { name, field, isColumn, missing };
  });
}
