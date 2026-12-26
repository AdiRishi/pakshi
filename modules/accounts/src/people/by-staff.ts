import { chooseLanguage } from "@repo/definition/texts";
import { isEmailAddress } from "@repo/definition/values";
import { Email } from "@repo/email";
import { refuseProblems } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import { Call, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { accounts } from "../contract/index.ts";
import { givenAddressEmail } from "../emails.ts";
import { forStaff } from "../texts/staff/index.ts";
import { updatePerson } from "./change.ts";
import { addPerson, addressTaken, asAccount, problemWithEmail, writtenEmail } from "./create.ts";
import { emailInvitation, signInLink } from "./invitation.ts";
import { showPerson } from "./list.ts";
import { readdress } from "./readdress.ts";
import { cleanEmail, findPerson, noAccount, versionOf } from "./rows.ts";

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

/** For somebody who can't read the old mailbox any more. They prove the new one when they sign in. */
export const changeAddress = Effect.fn("accounts.change_address")(function* ({
  id,
  version,
  email: written,
}: Input<"change_address">) {
  const { definition } = (yield* Call).release;
  const address = cleanEmail(written);
  if (!isEmailAddress(address))
    yield* refuseProblems("accounts", [problemWithEmail({ is: "badly written", format: "email" })]);
  const person = (yield* findPerson(id)) ?? (yield* noAccount(id));
  if (version !== (yield* versionOf(person)))
    return yield* staffRefusal("condition", forStaff.said("person.changed"));
  if (address === person.email) return yield* showPerson(person);
  const reader = chooseLanguage(person.language ?? "", definition);
  const done = yield* readdress(id, { address, isProven: false, reader });
  if (done.is === "taken") return yield* addressTaken;
  if (done.after.may_sign_in && definition.email)
    yield* (yield* Email).tell(
      givenAddressEmail,
      { site: definition.name, link: yield* signInLink },
      { to: address, reader, secret: false },
    );
  return yield* showPerson(done.after);
});

/** Also gives an account to somebody who had none. */
export const invitePerson = Effect.fn("accounts.invite")(function* ({ id }: Input<"invite">) {
  const row = yield* updatePerson(id, {}, { letIn: true });
  yield* emailInvitation(yield* asAccount(row), yield* whoAsks);
});
