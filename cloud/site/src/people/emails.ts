import { hashOf, type OrganizationRole } from "@repo/cloud-contract";

import { consoleTitle, site } from "../site";

interface Invitation {
  readonly email: string;
  readonly role: OrganizationRole;
  readonly organization: string;
  readonly by: string;
}

export const emailInvitation = ({ email, role, organization, by }: Invitation) => {
  const subject = `${by} invited you to join ${organization} on ${consoleTitle}`;
  return site.system.email.send({
    to: email,
    subject,
    text: `${subject} as ${role === "owner" ? "an owner" : "a member"}. Sign in as ${email} and accept or decline the invitation in Sites within seven days. An organization owner grants permissions for each site separately.\n\n${site.url("/sites")}`,
  });
};

interface Admission {
  readonly email: string;
  readonly isAdministrator: boolean;
  readonly by: string | null;
}

export const emailAdmission = ({ email, isAdministrator, by }: Admission) => {
  const subject =
    by === null ? `You can now sign in to ${consoleTitle}` : `${by} added you to ${consoleTitle}`;
  const access = isAdministrator
    ? "As an administrator, you manage people, organizations, websites and Pakshi versions."
    : "After you join an organization, an owner can grant you access to its sites.";
  return site.system.email.send({
    to: email,
    ...(by === null && { once: `administrator:${hashOf(site.secrets.ADMINISTRATOR)}` }),
    subject,
    text: `${subject}. ${access}\n\nSign in with ${email} to get a code by email.\n\n${site.url("/sites")}\n\nIf you didn't expect this email, you can ignore it.`,
  });
};
