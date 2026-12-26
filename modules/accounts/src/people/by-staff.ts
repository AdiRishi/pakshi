import { inEnglish } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import { Call, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { accounts } from "../contract/index.ts";
import { forStaff } from "../texts/staff/index.ts";
import { updateAccount } from "./change.ts";
import { findOrAdd } from "./create.ts";
import { emailInvitation } from "./invitation.ts";
import { showPerson } from "./list.ts";
import { findById, noAccount } from "./rows.ts";

type Input<Name extends keyof (typeof accounts)["operations"]> = InputOf<typeof accounts, Name>;

const isKnown = forStaff.said("address.taken");

/** The invitation names the member of staff. */
const whoAsks = Effect.map(Call, ({ staff }) => ({ from: staff?.name }));

export const createPerson = Effect.fn("accounts.create")(function* ({
  person,
  invite,
}: Input<"create">) {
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
  return yield* showPerson(row);
});

export const changePerson = Effect.fn("accounts.change")(function* ({
  id,
  version,
  values,
}: Input<"change">) {
  return yield* showPerson(yield* updateAccount(id, values, version));
});

export const invitePerson = Effect.fn("accounts.invite")(function* ({ id }: Input<"invite">) {
  const account = yield* findById(id);
  if (!account) return yield* noAccount(id);
  yield* emailInvitation(account.email, yield* whoAsks);
});
