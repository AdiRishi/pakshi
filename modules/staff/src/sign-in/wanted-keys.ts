import type { Json } from "@repo/definition/wire";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { refuseBeyondLimit } from "../browser/attempts.ts";
import { openInvitation } from "../team/invitations.ts";
import { newSalt, saltOf, type WantedKey } from "./made-keys.ts";
import { openLink } from "./new-password.ts";
import { openSuccessor } from "./successor.ts";

const findHash = SqlSchema.findOneOption({
  Request: Schema.String,
  Result: Schema.Struct({ password: Schema.String }),
  execute: (email) =>
    Effect.flatMap(
      Database,
      ({ sql }) => sql`SELECT password FROM staff_accounts
        JOIN staff_users ON staff_users.id = userId
        WHERE email = ${email} AND password IS NOT NULL`,
    ),
});

/** For an address that nobody has, the same work with another salt. So the time says nothing. */
const known = Effect.fnUntraced(function* (email: string, password: string) {
  const found = yield* Effect.orDie(findHash(email));
  return {
    password,
    salt: Option.match(found, { onNone: newSalt, onSome: (row) => saltOf(row.password) }),
  } satisfies WantedKey;
});
const chosen = (password: string): WantedKey => ({ password, salt: newSalt() });

const reading = <Input>(schema: Schema.Codec<Input, unknown>) => {
  const decode = Schema.decodeUnknownOption(schema);
  return (input: Json) => decode(input);
};
const readSignIn = reading(Schema.Struct({ email: Schema.String, password: Schema.String }));
const readWithLink = reading(Schema.Struct({ token: Schema.String, password: Schema.String }));
const readPassword = reading(Schema.Struct({ password: Schema.String }));
const readChange = reading(Schema.Struct({ current: Schema.String, next: Schema.String }));

/**
 * The keys that a call needs before it runs. Whoever tried too often, or has a link that is over, is
 * refused here, before anybody works for them. An input that can't be read needs none, because the
 * call itself refuses it.
 */
export const keysForSignIn = Effect.fnUntraced(function* (call: string, input: Json) {
  switch (call) {
    case "sign_in.start": {
      const asked = Option.getOrNull(readSignIn(input));
      if (!asked) return [];
      const email = asked.email.trim().toLowerCase();
      yield* refuseBeyondLimit(email);
      return [yield* known(email, asked.password)];
    }
    case "sign_in.prepare_successor": {
      const asked = Option.getOrNull(readWithLink(input));
      if (!asked) return [];
      const claim = yield* openSuccessor(asked.token);
      yield* refuseBeyondLimit(claim.email);
      return [chosen(asked.password)];
    }
    case "sign_in.accept_invitation": {
      const asked = Option.getOrNull(readWithLink(input));
      if (!asked) return [];
      yield* openInvitation(asked.token);
      return [chosen(asked.password)];
    }
    case "sign_in.set_password": {
      const asked = Option.getOrNull(readWithLink(input));
      if (!asked) return [];
      yield* openLink(asked.token);
      return [chosen(asked.password)];
    }
    default:
      return [];
  }
});

/** The same for whoever is signed in. */
export const keysForMember = Effect.fnUntraced(function* (
  { email }: { readonly email: string },
  call: string,
  input: Json,
) {
  switch (call) {
    case "staff.change_password": {
      const asked = Option.getOrNull(readChange(input));
      return asked ? [yield* known(email, asked.current), chosen(asked.next)] : [];
    }
    case "staff.connect_authenticator":
    case "staff.disconnect_authenticator":
    case "staff.renew_recovery_codes": {
      const asked = Option.getOrNull(readPassword(input));
      return asked ? [yield* known(email, asked.password)] : [];
    }
    default:
      return [];
  }
});
