import { keyOf } from "@repo/fields";
import { Call, mayDo } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { AccountFields } from "../fields/kinds.ts";
import type { PersonRow } from "./rows.ts";

/** The site's own fields that hold another phone number, by the keys of their values. */
export const phoneKeys = (fields: AccountFields) =>
  Object.entries(fields).flatMap(([name, field]) =>
    field.kind === "text" && field.format === "phone" ? [keyOf(name, field)] : [],
  );

/**
 * What staff call these people: by name, or else by their address or phone number, which only those
 * read who may look people up. Somebody whom they can call nothing is left out.
 */
export const callPeople = Effect.fnUntraced(function* (rows: readonly PersonRow[]) {
  const seesPeople = mayDo((yield* Call).staff, "people.read");
  return new Map(
    rows.flatMap(({ id, name, email, phone, user_id }) => {
      const called = name || (seesPeople && (email || phone || user_id));
      return called ? [[id, called] as const] : [];
    }),
  );
});
