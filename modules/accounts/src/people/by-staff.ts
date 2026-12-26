import { inEnglish } from "@repo/definition/texts";
import type { Values } from "@repo/fields";
import { Call, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";
import { updateAccount } from "./change.ts";
import { findOrAdd, type Adding } from "./create.ts";
import { emailInvitation } from "./invitation.ts";
import { openAccount } from "./list.ts";
import { findById, noAccount } from "./rows.ts";

const isKnown = forStaff.said("address.taken");

/** The invitation names the member of staff. */
const whoAsks = Effect.map(Call, ({ staff }) => ({ from: staff?.name }));

export const createPerson = Effect.fn("accounts.create")(function* ({
  person,
  invite,
}: Pick<Adding, "person"> & { readonly invite: boolean }) {
  const { row, isNew } = yield* findOrAdd(person);
  if (!isNew)
    return yield* staffRefusal("duplicate", isKnown, {
      fields: ["email"],
      problems: [
        {
          field: "email",
          path: "email",
          label: "Email",
          message: inEnglish(isKnown),
          says: isKnown,
        },
      ],
    });
  if (invite) yield* emailInvitation(row.email, yield* whoAsks);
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
  yield* emailInvitation(account.email, yield* whoAsks);
});
