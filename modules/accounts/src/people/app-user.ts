import { isEmailAddress } from "@repo/definition/values";
import type { AppUser } from "@repo/definition/wire";
import { Email } from "@repo/email";
import { Files } from "@repo/files";
import { Call, Database, moveHistory, Refusal, tell, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { accounts } from "../contract/index.ts";
import { accountFields } from "../fields/kinds.ts";
import { tellJoined } from "../sign-in/let-in.ts";
import { missingOf } from "./change.ts";
import { encodeFields, newPerson, tellCreated, useFiles } from "./create.ts";
import { deleteAccount } from "./delete.ts";
import {
  accountSettings,
  changedTo,
  cleanEmail,
  findGuest,
  findUser,
  foldedPerson,
  type PersonRow,
} from "./rows.ts";

const inApp = Effect.gen(function* () {
  if ((yield* accountSettings).join !== "app")
    return yield* new Refusal({
      code: "invalid",
      message: "Only an app that signs in its own users can do this.",
    });
});

export const deleteUser = Effect.fnUntraced(function* ({ userId }: { readonly userId: string }) {
  yield* inApp;
  const user = yield* findUser(userId);
  if (user) yield* deleteAccount(user.id);
}, transaction);

/** A guest who was already known by this address can have paid before the app verified it. */
const claim = Effect.fnUntraced(function* (
  account: string,
  email: string,
  guest: PersonRow | null,
) {
  const { sql, batch } = yield* Database;
  const person = guest && guest.id !== account ? guest.id : null;
  yield* tell(accounts, "claimed", { account, email, person });
  if (!person) return;
  yield* batch([
    sql`UPDATE OR IGNORE accounts_in_groups SET account_id = ${account} WHERE account_id = ${person}`,
    ...(yield* moveHistory(person, account)),
    ...(yield* Email).keepRecipient(account, { account: person }),
    (yield* Files).forget("accounts", [person]),
    sql`INSERT INTO accounts_merged_guests (guest_id, account_id) VALUES (${person}, ${account})`,
    sql`DELETE FROM accounts WHERE id = ${person}`,
  ]);
});

const bringCart = Effect.fnUntraced(function* ({ id }: PersonRow) {
  const { visitor, release } = yield* Call;
  if (visitor?.guest && release.definition.shop)
    yield* tell(accounts, "visiting", { account: id, guest: visitor.guest });
});

/** The app's ID is permanent. Its address and even proof of that address can change. */
export const syncUser = Effect.fn("accounts.sync")(
  function* (user: AppUser) {
    yield* inApp;
    const { sql, batch } = yield* Database;
    const email = user.email === null ? null : cleanEmail(user.email);
    if (email !== null && !isEmailAddress(email))
      return yield* new Refusal({
        code: "invalid",
        message: "The app gave Pakshi an invalid email address.",
      });
    const details = {
      user_id: user.id,
      email,
      email_proven: email !== null && user.emailVerified,
      name: user.name ?? null,
      phone: user.phone ?? null,
    };
    const known = yield* findUser(user.id);
    if (
      known &&
      known.email === email &&
      known.email_proven === details.email_proven &&
      known.name === details.name &&
      known.phone === details.phone
    )
      return known;

    const verifying = details.email_proven && (!known?.email_proven || known.email !== email);
    const [other] = verifying
      ? yield* sql`SELECT 1 FROM accounts WHERE email = ${email}
    AND (user_id <> ${user.id} OR (user_id IS NULL AND may_sign_in = 1)) LIMIT 1`
      : [];
    const address = verifying && !other ? email : null;
    const guest = address ? yield* findGuest(address) : null;
    const before = known ?? guest;
    const joined_at = before?.joined_at ?? (yield* Clock.currentTimeMillis);
    let row: PersonRow;
    if (before) {
      const fields =
        known && guest
          ? {
              ...known.fields,
              ...missingOf(
                accountFields((yield* Call).release.definition),
                known.fields,
                guest.fields,
              ),
            }
          : before.fields;
      const language = before.language ?? guest?.language ?? null;
      row = yield* changedTo(before, {
        ...before,
        ...details,
        fields,
        language,
        joined_at,
        may_sign_in: true,
      });
      if (known && before.email !== email) {
        if (before.email_proven && before.email !== null)
          yield* batch([
            ...(yield* Email).keepRecipient(row.id, { address: before.email }),
            sql`INSERT INTO accounts_former_addresses VALUES (${row.id}, ${before.email})
              ON CONFLICT DO NOTHING`,
          ]);
        yield* tell(accounts, "readdressed", {
          account: row.id,
          proven: null,
          before: before.email,
          now: email,
        });
      }
      yield* batch([
        sql`UPDATE accounts SET user_id = ${user.id}, email = ${email}, email_proven = ${Number(row.email_proven)},
        fields = ${yield* encodeFields(fields)}, folded = ${foldedPerson(row)}, language = ${language},
        name = ${row.name}, phone = ${row.phone}, joined_at = ${joined_at}, may_sign_in = 1,
        updated_at = ${row.updated_at}, version = ${row.version} WHERE id = ${row.id}`,
        ...(known && guest ? yield* useFiles(row.id, fields) : []),
        ...(known ? [] : yield* tellCreated(row)),
      ]);
    } else {
      const made = yield* newPerson(
        { ...details, language: null, fields: {}, may_sign_in: true, joined_at },
        user.id,
      );
      yield* batch(made.statements);
      row = made.row;
    }
    if (!known) yield* batch(yield* tellJoined(row));
    if (address) yield* claim(row.id, address, guest);
    return row;
  },
  Effect.tap(bringCart),
  transaction,
);
