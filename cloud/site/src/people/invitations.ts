import { Refused, type OrganizationRole } from "@repo/cloud-contract";
import { installationSettings } from "@repo/cloud-contract/installation-settings";
import { isOpenTo } from "@repo/definition";
import type { Account, RecordOf } from "pakshi";

import { failWith } from "../data/refusals";
import { noteIn } from "../deeds/note";
import { limitTo } from "../platform";
import { week } from "../projects/previews";
import { site } from "../site";
import { emailInvitation } from "./emails";
import { membershipChange, onlyWhileOwner } from "./ownership";
import { type openOrganizationFor } from "./people";
import { findOwnRemoval, giveAway, isKeptOut } from "./removal";
import { hasOrganizationRole } from "./roles";
import { hasChanged, save } from "./save";

type Organization = Awaited<ReturnType<typeof openOrganizationFor>>;
type Recipient = Pick<Account, "id" | "email">;

async function recipient(email: string, administrator: boolean, resending: boolean) {
  const known = await site.system.accounts.get({ email });
  if (known) return known;
  if (resending) throw hasChanged();
  const isSomebodyElse = administrator && !(await findOwnRemoval(email)) && (await giveAway(email));
  if (await isKeptOut(email))
    throw new Refused({
      reason: `An administrator removed ${email} from ${installationSettings.name}. Restore console access first.`,
    });
  if (!administrator && !isOpenTo(installationSettings.join, email))
    throw new Refused({
      reason: `${email} is outside the sign-in domains for ${installationSettings.name}. Only an administrator can invite somebody from outside.`,
    });
  return site.system.accounts
    .add({ email }, { isSomebodyElse })
    .catch(failWith("This account is blocked.", "not_allowed"));
}

async function authorityOf({ right }: Organization) {
  if (right.from === "administrators") return { administratorId: right.id };
  const owner = await site.system.data.memberships.get({ id: right.id });
  if (owner?.role !== "owner") throw hasChanged();
  return { ownerId: owner.id, ownerTerm: owner.ownerTerm };
}

export async function inviteToOrganization(
  organization: Organization,
  email: string,
  role: OrganizationRole,
  replacing?: string,
) {
  const { id: organizationId, actor, right } = organization;
  await limitTo(30, "invitation", organizationId);
  const { id: accountId } = await recipient(
    email,
    right.from === "administrators",
    replacing !== undefined,
  );
  const change = await membershipChange(accountId);
  const key = { accountId, organizationId };
  const [member, previous, authority] = await Promise.all([
    site.system.data.memberships.get(key),
    site.system.data.invitations.all({ where: { organizationId, or: [{ accountId }, { email }] } }),
    authorityOf(organization),
  ]);
  if (member)
    throw new Refused({ reason: "This person has a role there already. You can change it." });
  if (replacing && !previous.some((one) => one.id === replacing && one.accountId === accountId))
    throw hasChanged();
  if (previous.length) await limitTo(5, "invitation", accountId);
  const by = actor.email;
  await save(
    organization,
    (data) => {
      change(data);
      for (const { id } of previous) data.invitations.delete(id, { forever: true });
      data.invitations.create({
        ...key,
        email,
        role,
        by,
        ...authority,
        expiresAt: new Date(site.now().getTime() + week),
      });
      noteIn(data, actor, { what: "person.invited", about: email, organization, role });
    },
    { ifAccountsActive: [{ id: accountId }, { id: actor.accountId }] },
  );
  await emailInvitation({ email, role, organization: organization.name, by });
}

export async function manageInvitation(
  organization: Organization,
  id: string,
  choice: "resend" | "revoke",
) {
  const pending = await site.system.data.invitations.get({ id });
  if (pending?.organizationId !== organization.id || !hasOrganizationRole(pending))
    throw hasChanged();
  const { email, role } = pending;
  if (choice === "resend") return inviteToOrganization(organization, email, role, id);
  await save(organization, (data) => {
    data.invitations.delete(id, { forever: true });
    noteIn(data, organization.actor, {
      what: "person.invitation_revoked",
      about: email,
      organization,
      role,
    });
  });
}

const include = { organization: true, owner: true, administrator: true } as const;
type Membership = Pick<RecordOf<typeof site.system.data.memberships>, "role" | "ownerTerm">;
type Sent = Pick<RecordOf<typeof site.system.data.invitations>, "expiresAt" | "ownerTerm"> & {
  readonly owner: Membership | null;
  readonly administrator: object | null;
};

/** Whether it hasn't run out, and whoever sent it still may invite somebody. */
const isOpen = ({ expiresAt, owner, ownerTerm, administrator }: Sent) =>
  expiresAt > site.now() &&
  (administrator !== null || (owner?.role === "owner" && owner.ownerTerm === ownerTerm));

export async function sentInvitations(organizationId: string) {
  const invitations = await site.system.data.invitations.all({
    where: { organizationId },
    include: { ...include, account: true },
  });
  return invitations.filter(hasOrganizationRole).map((invitation) => {
    const { id, email, role, expiresAt, account } = invitation;
    // It is for one account and one address, so nobody can accept it or get it again after a change.
    const state = account?.email !== email ? "moved" : isOpen(invitation) ? "open" : "ended";
    return { id, email, role, expiresAt, state } as const;
  });
}

export async function receivedInvitations({ id: accountId, email }: Recipient) {
  const invitations = await site.system.data.invitations.all({
    where: { accountId, email },
    include,
  });
  return invitations
    .filter(hasOrganizationRole)
    .filter(isOpen)
    .flatMap(({ id, organization, role, by, expiresAt }) =>
      organization
        ? [
            {
              id,
              organization: organization.name,
              organizationId: organization.id,
              role,
              by,
              expiresAt,
            },
          ]
        : [],
    );
}

export async function answerInvitation(
  { id: accountId, email }: Recipient,
  id: string,
  choice: "accept" | "decline",
) {
  const pending = await site.system.data.invitations.get({ id }, { include });
  if (
    !pending?.organization ||
    !hasOrganizationRole(pending) ||
    pending.accountId !== accountId ||
    pending.email !== email
  )
    throw hasChanged();
  const { organization, organizationId, role, owner, ownerTerm, administrator } = pending;
  const accepting = choice === "accept";
  const change = accepting ? await membershipChange(accountId) : null;
  const inviter = administrator ?? owner;
  if (!inviter) throw hasChanged();
  const actor = { accountId, email, deployKey: null };
  await save(
    null,
    (data) => {
      data.invitations.delete(id, {
        forever: true,
        if: { accountId, email, organizationId, expiresAt: { gt: site.now() } },
      });
      if (change) {
        if (administrator)
          data.administrators.update(administrator.id, { since: administrator.since });
        else if (owner && ownerTerm !== null)
          onlyWhileOwner(data, { id: owner.id, organizationId, ownerTerm });
        else throw hasChanged();
        change(data);
        data.memberships.create({ accountId, organizationId, role });
      }
      noteIn(data, actor, {
        what: accepting ? "person.joined" : "person.declined",
        about: email,
        organization,
        role,
      });
    },
    {
      ifAccountsActive: [
        { id: accountId, verifiedEmail: email },
        ...(accepting ? [{ id: inviter.accountId }] : []),
      ],
    },
  );
}
