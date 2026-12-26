import { Email } from "@repo/email";
import { Call, Database, forEachStudioLanguage, lineFor, onlyRefusals } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { ownerRole } from "../contract/role.ts";
import { copiedPasswordLinkLasts } from "../sign-in/links.ts";
import { addPasswordLink, findMember } from "../sign-in/new-password.ts";
import { forStaff } from "../texts/staff/index.ts";
import { addInvitation, cleanAddress } from "./invitations.ts";
import { memberThing } from "./things.ts";

/** Whoever can deploy can get into Studio like this, so those who are its owners hear about it. */
const tellOwners = Effect.fnUntraced(function* (email: string, isMember: boolean) {
  const { definition } = (yield* Call).release;
  if (!definition.email) return;
  const { sendToStaff } = yield* Email;
  const { sql } = yield* Database;
  const readOwners = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ email: Schema.String }),
    execute: () => sql`SELECT email FROM staff_users WHERE role = ${ownerRole}`,
  });
  const { name: site } = definition;
  const texts = yield* forEachStudioLanguage((reader) => {
    const say = forStaff.in(reader);
    const what = say(isMember ? "mail.ownerPassword" : "mail.ownerNew", { email, site });
    return { subject: say("mail.owner", { site }), text: say("mail.ownerText", { what }) };
  });
  yield* Effect.forEach(
    yield* readOwners(),
    (owner) => sendToStaff({ to: owner.email, secret: false, texts }),
    { discard: true },
  );
});

/**
 * For the command line, whose user already has power over everything. The first owner has nobody to
 * invite them. Somebody who is on the staff gets a link for a new password instead, because the only
 * owner of a site without emails could never get back in otherwise.
 */
export const linkForOwner = Effect.fn("linkForOwner")(function* (text: string) {
  const email = yield* cleanAddress(text);
  const member = yield* findMember(email);
  const link = member
    ? yield* addPasswordLink(member.id, copiedPasswordLinkLasts)
    : yield* addInvitation({ email, role: ownerRole, invitedBy: null });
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
