import { Database } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { copiedPasswordLinkLasts } from "../sign-in/links.ts";
import { addPasswordLink } from "../sign-in/new-password.ts";
import { cleanAddress, addInvitation } from "./invitations.ts";

/**
 * For the command line, whose user already has power over everything. The first owner has nobody to
 * invite them. Somebody who is on the staff gets a link for a new password instead, because the only
 * owner of a site without emails could never get back in otherwise.
 */
export const linkForOwner = Effect.fn("linkForOwner")(function* (origin: string, text: string) {
  const { sql } = yield* Database;
  const email = yield* cleanAddress(text);
  const [member] = yield* sql<{ id: string }>`SELECT id FROM staff_users WHERE email = ${email}`;
  return member
    ? yield* addPasswordLink(origin, member.id, copiedPasswordLinkLasts)
    : yield* addInvitation({ origin, email, role: "owner", invitedBy: null });
});
