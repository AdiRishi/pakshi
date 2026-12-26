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
 * The address that a file gives to somebody whom an earlier import made of the same row. One that they
 * had before is older than theirs. Any other corrects it, as staff can, or is refused for the same
 * reasons.
 */
const correctionOf = Effect.fnUntraced(function* (id: string, email: string | null) {
  if (email === null) return undefined;
  const { sql } = yield* Database;
  const [older] = yield* sql`SELECT 1 FROM accounts_former_addresses
    WHERE account_id = ${id} AND address = ${email}`;
  return older ? undefined : email;
});

/**
 * Whoever is new has no account yet, so the site hears of nobody and nobody gets a welcome from it. They
 * have one when they first sign in, or when staff invite them. `known` is who it is, if somebody
 * remembers that.
 */
export const bringIn = Effect.fnUntraced(function* (person: Values, known: string | null) {
  const { email: written, ...values } = person;
  const address = writtenEmail(written);
  const id = known ?? (yield* findByAnyAddress(address ?? ""));
  const email = known === null ? undefined : yield* correctionOf(known, address);
  if (id !== null) return (yield* updatePerson(id, values, { onlyMissing: true, email })).id;
  return (yield* addPerson(person, { needsEmail: true, hasAccount: false })).row.id;
});
