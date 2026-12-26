import type { Values } from "@repo/fields";
import { Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { forStaff } from "../texts/staff/index.ts";
import { updatePerson } from "./change.ts";
import { addPerson, writtenEmail } from "./create.ts";
import { findPersonByEmail } from "./rows.ts";

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

/** Whose address this is, or was. A file can be older than a new address. */
const findByAnyAddress = Effect.fnUntraced(function* (email: string) {
  const known = yield* findPersonByEmail(email);
  if (known?.unfinished_since === null) return known.id;
  const { sql } = yield* Database;
  const [one, other] = yield* readIds(sql`SELECT account_id AS id FROM accounts_former_addresses
    WHERE address = ${email} LIMIT 2`);
  if (other)
    return yield* staffRefusal("invalid", forStaff.said("address.hadBySeveral", { email }), {
      fields: ["email"],
    });
  return one?.id ?? null;
});

/**
 * Whoever is new has no account yet, so the site hears of nobody and nobody gets a welcome from it. They
 * have one when they first sign in, or when staff invite them. `known` is who it is, if somebody
 * remembers that.
 */
export const bringIn = Effect.fnUntraced(function* (person: Values, known: string | null) {
  const { email: written, ...values } = person;
  const id = known ?? (yield* findByAnyAddress(writtenEmail(written) ?? ""));
  if (id !== null) return (yield* updatePerson(id, values, { onlyMissing: true })).id;
  return (yield* addPerson(person, { needsEmail: true, hasAccount: false })).row.id;
});
