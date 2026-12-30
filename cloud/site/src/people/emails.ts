import { hashOf, type TeamRole } from "@repo/cloud-contract";
import { organization } from "@repo/cloud-contract/organization";

import { site } from "../site";

const abilities = {
  administrator:
    "As an administrator, you look after everything: people and teams, every website, and the versions of Pakshi.",
  lead: "As a lead, you can make and delete websites, connect domains, and choose who works in the team.",
  developer: "You can deploy, go back to an earlier release, and see what is online.",
} satisfies Record<TeamRole | "administrator", string>;
const noAbility = "You can sign in now. You see its websites once somebody adds you to a team.";

export interface Invited {
  readonly email: string;
  /** `null` as long as they are in no team. */
  readonly role: TeamRole | "administrator" | null;
  /** `null` for an administrator, or while there is only one. */
  readonly team: string | null;
  /** The address of whoever invites, or `null` for the installation itself. */
  readonly by: string | null;
}

export const emailInvitation = ({ email, role, team, by }: Invited) => {
  const place = team === null ? organization.name : `the team ${team} of ${organization.name}`;
  const what = by === null ? `You belong to ${place} now` : `${by} added you to ${place}`;
  return site.system.email.send({
    to: email,
    ...(by === null && { once: `administrator:${hashOf(site.secrets.ADMINISTRATOR)}` }),
    subject: `${what} on Pakshi`,
    text: `${what}. Its websites run on Pakshi. ${role === null ? noAbility : abilities[role]}\n\nSign in here with this email address, ${email}. You then get a code by email, so you don't need a password:\n\n${site.url("/sites")}\n\nIf you didn't expect this email, you can ignore it.`,
  });
};
