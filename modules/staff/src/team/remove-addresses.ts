import { inboxOf } from "@repo/definition/values";
import {
  Database,
  isOneOf,
  lineFor,
  onlyRefusals,
  rowsOf,
  tell,
  transaction,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { team } from "../contract/index.ts";
import { ownerRole } from "../contract/role.ts";
import { memberThing } from "./things.ts";

const readMembers = rowsOf(
  Schema.Struct({
    id: Schema.String,
    email: Schema.String,
    /** The address of whoever invited them, if anybody did. */
    broughtBy: Schema.NullOr(Schema.String),
  }),
);

const readLinks = rowsOf(
  Schema.Struct({
    tokenHash: Schema.String,
    email: Schema.NullOr(Schema.String),
    askedBy: Schema.NullOr(Schema.String),
  }),
);

/**
 * For whoever runs the hosting: takes the people with these mailboxes off the staff, with their
 * sessions and every link that could bring them back. It is safe to repeat. The last owner goes too,
 * and then somebody has to make another one from outside. Whom they have invited stays, and is named,
 * because one of those can be themselves with a private address.
 */
export const removeAddresses = Effect.fn("removeAddresses")(function* (written: readonly string[]) {
  const inboxes = new Set(written.map((email) => inboxOf(email.trim())));
  const isTheirs = (email: string | null) => email !== null && inboxes.has(inboxOf(email));
  const { sql } = yield* Database;
  return yield* transaction(
    Effect.gen(function* () {
      const everybody = yield* readMembers(
        sql`SELECT id, email, broughtBy FROM staff_users ORDER BY email`,
      );
      const { gone = [], staying = [] } = Object.groupBy(everybody, ({ email }) =>
        isTheirs(email) ? "gone" : "staying",
      );
      for (const { id, email } of gone) {
        const { statement } = yield* lineFor({
          operation: "staff.remove_from_outside",
          did: "staff.staff.did.staff.remove_from_outside",
          thing: yield* onlyRefusals(memberThing({ id })),
        });
        yield* statement;
        yield* sql`DELETE FROM staff_users WHERE id = ${id}`;
        yield* tell(team, "left", { email });
      }
      const links = yield* readLinks(sql`SELECT token_hash AS tokenHash, email, asked_by AS askedBy
          FROM staff_invitations
        UNION ALL SELECT token_hash, NULL, asked_by FROM staff_password_links`);
      const over = links.flatMap(({ tokenHash, email, askedBy }) =>
        isTheirs(email) || isTheirs(askedBy) ? [tokenHash] : [],
      );
      yield* sql`DELETE FROM staff_invitations WHERE ${isOneOf(sql, "token_hash", over)}`;
      yield* sql`DELETE FROM staff_password_links WHERE ${isOneOf(sql, "token_hash", over)}`;
      const [owner] = yield* sql`SELECT 1 FROM staff_users WHERE role = ${ownerRole} LIMIT 1`;
      return {
        removed: gone.map(({ email }) => email),
        hasOwner: owner !== undefined,
        invited: staying.flatMap(({ email, broughtBy: by }) =>
          by !== null && isTheirs(by) ? [{ email, by }] : [],
        ),
      };
    }),
  );
});
