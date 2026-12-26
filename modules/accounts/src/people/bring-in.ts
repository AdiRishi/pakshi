import type { Values } from "@repo/fields";
import * as Effect from "effect/Effect";

import { updatePerson } from "./change.ts";
import { addPerson, writtenEmail } from "./create.ts";
import { findPersonByEmail } from "./rows.ts";

/**
 * Whoever is new has no account yet, so the site hears of nobody and nobody gets a welcome from it. They
 * have one when they first sign in, or when staff invite them.
 */
export const bringIn = Effect.fnUntraced(function* (person: Values) {
  const { email: written, ...values } = person;
  const known = yield* findPersonByEmail(writtenEmail(written) ?? "");
  const { id } =
    known && known.unfinished_since === null
      ? yield* updatePerson(known.id, values, { onlyMissing: true })
      : (yield* addPerson(person, { needsEmail: true, hasAccount: false })).row;
  return id;
});
