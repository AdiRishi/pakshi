import type { OrganizationRole } from "@repo/cloud-contract";
import { type RecordOf, refused } from "pakshi";

import { say } from "../say";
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

type Admission = { readonly email: string } & (
  | { readonly isAdministrator: boolean; readonly by: string; readonly once?: never }
  | { readonly isAdministrator: true; readonly by: null; readonly once: string }
);

export const emailAdmission = ({ email, isAdministrator, by, once }: Admission) => {
  const subject =
    by === null ? `You can now sign in to ${consoleTitle}` : `${by} added you to ${consoleTitle}`;
  const access = isAdministrator
    ? "As an administrator, you manage people, organizations, websites and Pakshi versions."
    : "After you join an organization, an owner can grant you access to its sites.";
  return site.system.email.send({
    to: email,
    ...(once && { once }),
    subject,
    text: `${subject}. ${access}\n\nSign in with ${email} to get a code by email.\n\n${site.url("/sites")}\n\nIf you didn't expect this email, you can ignore it.`,
  });
};

type Notice = RecordOf<typeof site.system.data.administratorNotices>;

function emailAdministrator({ id, email, createdAt }: Notice, to: string) {
  const once = `administrator:${id}`;
  if (to === email) return emailAdmission({ email, isAdministrator: true, by: null, once });
  return site.system.email.send({
    to,
    once: `${once}:${to}`,
    subject: `Administrator recovery on ${consoleTitle}`,
    text: `Someone used the recovery command to give ${email} administrator access to ${consoleTitle} on ${say(createdAt)}.\n\nIf you didn't expect this, review the account in People and remove administrator access if necessary.\n\n${site.url("/people")}`,
  });
}

export async function sendAdministratorNotices(notice: Notice) {
  const { id, recipients } = notice;
  const pending = [];
  for (const recipient of recipients) {
    try {
      await emailAdministrator(notice, recipient.email);
    } catch {
      pending.push(recipient);
    }
  }
  const { administratorNotices } = site.system.data;
  try {
    if (!pending.length) await administratorNotices.delete(id, { forever: true });
    else if (pending.length < recipients.length)
      await administratorNotices.update(notice, { recipients: pending });
  } catch (error) {
    // The scheduled retry can finish while the first attempt is still running.
    if (!refused(error, "condition", "not_found")) throw error;
  }
}

export async function retryAdministratorNotices() {
  for await (const notice of site.system.data.administratorNotices.all())
    await sendAdministratorNotices(notice);
}
