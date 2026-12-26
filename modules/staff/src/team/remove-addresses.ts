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

const readMembers = rowsOf(Schema.Struct({ id: Schema.String, email: Schema.String }));

/**
 * For whoever runs the hosting: takes the people with these addresses off the staff, with their
 * sessions and every link that could bring them back. It is safe to repeat. The last owner goes too,
 * and then somebody has to make another one from outside.
 */
export const removeAddresses = Effect.fn("removeAddresses")(function* (written: readonly string[]) {
  const emails = written.map((email) => email.trim().toLowerCase());
  const { sql } = yield* Database;
  return yield* transaction(
    Effect.gen(function* () {
      const gone = yield* readMembers(
        sql`SELECT id, email FROM staff_users WHERE ${isOneOf(sql, "email", emails)}`,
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
      return { removed: gone.map(({ email }) => email), hasOwner: owner !== undefined };
    }),
  );
});
