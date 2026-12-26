import { Email } from "@repo/email";
import { Call, Database, lineFor, onlyRefusals } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { ownerRole } from "../contract/role.ts";
import { ownerEmail } from "../emails.ts";
import { copiedPasswordLinkLasts } from "../sign-in/links.ts";
import { addPasswordLink, findMember } from "../sign-in/new-password.ts";
import { addInvitation, cleanAddress } from "./invitations.ts";
import { memberThing } from "./things.ts";

/** Whoever can deploy can get into Studio like this, so those who are its owners hear about it. */
const tellOwners = Effect.fnUntraced(function* (email: string, isMember: boolean) {
  const { definition } = (yield* Call).release;
  if (!definition.email) return;
  const { tellStaff } = yield* Email;
  const { sql } = yield* Database;
  const readOwners = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ email: Schema.String }),
    execute: () => sql`SELECT email FROM staff_users WHERE role = ${ownerRole}`,
  });
  yield* Effect.forEach(
    yield* readOwners(),
    (owner) =>
      tellStaff(ownerEmail, () => ({ site: definition.name, email, isMember }), {
        to: owner.email,
        secret: false,
      }),
    { discard: true },
  );
});

/**
 * For the command line, whose user already has power over everything. The first owner has nobody to
 * invite them. Somebody who is on the staff gets a link for a new password instead, because the only
 * owner of a site without emails could never get back in otherwise. `askedBy` is the address of whoever
 * asked on Pakshi Cloud, and the link ends if they are removed there.
 */
export const linkForOwner = Effect.fn("linkForOwner")(function* (
  text: string,
  askedBy: string | null = null,
) {
  const email = yield* cleanAddress(text);
  const member = yield* findMember(email);
  const link = member
    ? yield* addPasswordLink(member.id, copiedPasswordLinkLasts, askedBy)
    : yield* addInvitation({ email, role: ownerRole, invitedBy: null, askedBy });
  const thing = yield* onlyRefusals(memberThing(member ? { id: member.id } : { email }));
  const { statement } = yield* lineFor({
    operation: "staff.link_for_owner",
    did: "staff.staff.did.staff.link_for_owner",
    thing,
  });
  yield* statement;
  yield* tellOwners(email, member !== undefined);
  return link;
});
