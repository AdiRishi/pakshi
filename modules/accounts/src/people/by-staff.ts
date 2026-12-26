import type { InputOf } from "@repo/module/contract";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { accounts } from "../contract/index.ts";
import { updatePerson } from "./change.ts";
import { addPerson, addressTaken, asAccount, writtenEmail } from "./create.ts";
import { emailInvitation } from "./invitation.ts";
import { showPerson } from "./list.ts";

type Input<Name extends keyof (typeof accounts)["operations"]> = InputOf<typeof accounts, Name>;

/** The invitation names the member of staff. */
const whoAsks = Effect.map(Call, ({ staff }) => ({ from: staff?.name }));

export const createPerson = Effect.fn("accounts.create")(function* ({
  person,
  invite,
}: Input<"create">) {
  const { row, isNew } = yield* addPerson(person, { needsEmail: invite });
  if (!isNew) return yield* addressTaken;
  if (invite) yield* emailInvitation(yield* asAccount(row), yield* whoAsks);
  return yield* showPerson(row);
});

export const changePerson = Effect.fn("accounts.change")(function* ({
  id,
  version,
  values: { email, ...changes },
}: Input<"change">) {
  const written = email === undefined ? undefined : writtenEmail(email);
  return yield* showPerson(yield* updatePerson(id, changes, { version, email: written }));
});

/** Also gives an account to somebody who had none. */
export const invitePerson = Effect.fn("accounts.invite")(function* ({ id }: Input<"invite">) {
  const row = yield* updatePerson(id, {}, { letIn: true });
  yield* emailInvitation(yield* asAccount(row), yield* whoAsks);
});
