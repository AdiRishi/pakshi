import { keyOf, type Stored, textOf } from "@repo/fields";
import { Call, mayDo } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { accountFields, type AccountFields } from "../fields/kinds.ts";
import type { AccountRow } from "./rows.ts";

/** The site's own fields that hold a phone number, by the keys of their values. */
export const phoneKeys = (fields: AccountFields) =>
  Object.entries(fields).flatMap(([name, field]) =>
    field.kind === "text" && field.format === "phone" ? [keyOf(name, field)] : [],
  );

/** The first phone number that somebody gave, if the site asks for one. */
export const phoneIn = (fields: AccountFields, stored: Stored) =>
  phoneKeys(fields)
    .map((key) => textOf(stored[key]))
    .find(Boolean) ?? null;

/**
 * What staff call these people: by name, or else by their address or phone number, which only those
 * read who may look people up. Somebody whom they can call nothing is left out.
 */
export const callPeople = Effect.fnUntraced(function* (rows: readonly AccountRow[]) {
  const { staff, release } = yield* Call;
  const fields = accountFields(release.definition);
  const seesPeople = mayDo(staff, "people.read");
  return new Map(
    rows.flatMap(({ id, name, email, fields: stored }) => {
      const called = name || (seesPeople && (email || phoneIn(fields, stored)));
      return called ? [[id, called] as const] : [];
    }),
  );
});
