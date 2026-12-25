import { Email } from "@repo/email";
import { Call, Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { copiedPasswordLinkLasts } from "../sign-in/links.ts";
import { addPasswordLink } from "../sign-in/new-password.ts";
import { cleanAddress, addInvitation } from "./invitations.ts";

/** Whoever can deploy can get into Studio like this, so those who are its owners hear about it. */
const tellOwners = Effect.fnUntraced(function* (email: string, isMember: boolean) {
  const { definition } = (yield* Call).release;
  if (!definition.email) return;
  const { sendToStaff } = yield* Email;
  const { sql } = yield* Database;
  const owners = yield* sql<{ email: string }>`SELECT email FROM staff_users WHERE role = 'owner'`;
  const { name } = definition;
  yield* Effect.forEach(
    owners,
    (owner) =>
      sendToStaff({
        to: owner.email,
        secret: false,
        texts: {
          en: {
            subject: `Somebody made a link into the Studio of ${name}`,
            text: `${isMember ? `With this link, ${email} chooses a new password for Studio.` : `With this link, ${email} becomes an owner of ${name} in Studio.`} It was made with \`pakshi owner\`, by somebody who can deploy the website.\n\nIf you didn't expect this, ask whoever looks after your website, and look under "Team" in Studio who is in it.`,
          },
          fr: {
            subject: `Quelqu'un a créé un lien vers le Studio de ${name}`,
            text: `${isMember ? `Avec ce lien, ${email} choisit un nouveau mot de passe pour Studio.` : `Avec ce lien, ${email} devient propriétaire de ${name} dans Studio.`} Il a été créé avec \`pakshi owner\`, par quelqu'un qui peut mettre le site en ligne.\n\nSi vous ne vous y attendiez pas, demandez à la personne qui s'occupe de votre site, et regardez dans Studio, sous « Équipe », qui en fait partie.`,
          },
        },
      }),
    { discard: true },
  );
});

/**
 * For the command line, whose user already has power over everything. The first owner has nobody to
 * invite them. Somebody who is on the staff gets a link for a new password instead, because the only
 * owner of a site without emails could never get back in otherwise.
 */
export const linkForOwner = Effect.fn("linkForOwner")(function* (origin: string, text: string) {
  const { sql } = yield* Database;
  const email = yield* cleanAddress(text);
  const [member] = yield* sql<{ id: string }>`SELECT id FROM staff_users WHERE email = ${email}`;
  const link = member
    ? yield* addPasswordLink(origin, member.id, copiedPasswordLinkLasts)
    : yield* addInvitation({ origin, email, role: "owner", invitedBy: null });
  yield* tellOwners(email, member !== undefined);
  return link;
});
