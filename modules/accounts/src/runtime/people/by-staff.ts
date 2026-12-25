import type { Values } from "@repo/fields";
import { staffRefusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { updateAccount } from "./change.ts";
import { findOrAdd } from "./create.ts";
import { emailInvitation } from "./invitation.ts";
import { openAccount } from "./list.ts";
import { findById, noAccount } from "./rows.ts";

const isKnown = {
  en: "There is an account with this address already.",
  fr: "Il existe déjà un compte avec cette adresse.",
};

export const createPerson = Effect.fn("accounts.create")(function* ({
  person,
  invite,
}: {
  readonly person: Values;
  readonly invite: boolean;
}) {
  const { row, isNew } = yield* findOrAdd(person);
  if (!isNew)
    return yield* staffRefusal("duplicate", isKnown, {
      fields: ["email"],
      problems: [
        { field: "email", path: "email", label: "Email", message: isKnown.en, words: isKnown },
      ],
    });
  if (invite) yield* emailInvitation(row.email);
  return yield* openAccount(row);
});

export const changePerson = Effect.fn("accounts.change")(function* ({
  id,
  version,
  values,
}: {
  readonly id: string;
  readonly version: string;
  readonly values: Values;
}) {
  yield* updateAccount(id, values, version);
  return yield* openAccount({ id });
});

export const invitePerson = Effect.fn("accounts.invite")(function* ({
  id,
}: {
  readonly id: string;
}) {
  const account = yield* findById(id);
  if (!account) return yield* noAccount(id);
  yield* emailInvitation(account.email);
});
