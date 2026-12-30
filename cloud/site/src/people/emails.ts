import { hashOf, type OrganizationRole } from "@repo/cloud-contract";

import { consoleTitle, site } from "../site";

const abilities = {
  administrator:
    "As an administrator, you look after everything: people and organizations, every website, and the versions of Pakshi.",
  owner:
    "As an owner, you can make and delete websites, connect domains, and choose who works in the organization.",
  member: "You can deploy, go back to an earlier release, and see what is online.",
} satisfies Record<OrganizationRole | "administrator", string>;
const noAbility = "You can see sites once somebody adds you to an organization.";

export interface Invited {
  readonly email: string;
  /** `null` as long as they are in no organization. */
  readonly role: OrganizationRole | "administrator" | null;
  /** `null` for an administrator, or while there is only one. */
  readonly organization: string | null;
  /** The address of whoever invites, or `null` for the installation itself. */
  readonly by: string | null;
}

export const emailInvitation = ({ email, role, organization, by }: Invited) => {
  const place =
    organization === null ? consoleTitle : `the organization ${organization} on ${consoleTitle}`;
  const what = by === null ? `You can now sign in to ${place}` : `${by} added you to ${place}`;
  return site.system.email.send({
    to: email,
    ...(by === null && { once: `administrator:${hashOf(site.secrets.ADMINISTRATOR)}` }),
    subject: what,
    text: `${what}. ${role === null ? noAbility : abilities[role]}\n\nSign in here with this email address, ${email}. You then get a code by email, so you don't need a password:\n\n${site.url("/sites")}\n\nIf you didn't expect this email, you can ignore it.`,
  });
};
