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

/**
 * For whoever runs the hosting: takes the people with exactly these addresses off the staff, with their
 * sessions and every link that could bring them back. It is safe to repeat. The last owner goes too,
 * and then somebody has to make another one from outside. Whoever may be the same person with another
 * address stays, and is named: one whom they invited, or one in the same mailbox.
 */
export const removeAddresses = Effect.fn("removeAddresses")(function* (written: readonly string[]) {
  const emails = written.map((email) => email.trim().toLowerCase());
  const readerOf = new Map(emails.map((email) => [inboxOf(email), email]));
  const { sql } = yield* Database;
  return yield* transaction(
    Effect.gen(function* () {
      const everybody = yield* readMembers(
        sql`SELECT id, email, broughtBy FROM staff_users ORDER BY email`,
      );
      const { gone = [], staying = [] } = Object.groupBy(everybody, ({ email }) =>
        emails.includes(email) ? "gone" : "staying",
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
      yield* sql`DELETE FROM staff_invitations
        WHERE ${isOneOf(sql, "email", emails)} OR ${isOneOf(sql, "asked_by", emails)}`;
      yield* sql`DELETE FROM staff_password_links WHERE ${isOneOf(sql, "asked_by", emails)}`;
      const [owner] = yield* sql`SELECT 1 FROM staff_users WHERE role = ${ownerRole} LIMIT 1`;
      return {
        removed: gone.map(({ email }) => email),
        hasOwner: owner !== undefined,
        staying: staying.flatMap(({ email, broughtBy }) => {
          const isInvited = broughtBy !== null && emails.includes(broughtBy);
          const of = isInvited ? broughtBy : readerOf.get(inboxOf(email));
          return of === undefined
            ? []
            : [{ email, of, why: isInvited ? "invited" : "mailbox" } as const];
        }),
      };
    }),
  );
});
