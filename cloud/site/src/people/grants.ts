import { NoProject, type SitePermission } from "@repo/cloud-contract";
import type { Account } from "pakshi";

import { ignore } from "../data/refusals";
import { noteIn } from "../deeds/note";
import { foundIn, openPlatform } from "../platform";
import { changesPerBatch, site } from "../site";
import { listMembers } from "./members";
import { onlyWhileOwner } from "./ownership";
import type { Asked } from "./people";
import { hasCurrentPermission } from "./roles";
import { hasChanged, save } from "./save";

type Caller = Pick<Account, "id" | "email">;

async function ownerOf(accountId: string, organizationId: string) {
  const owner = await site.system.data.memberships.get({ accountId, organizationId });
  return owner?.role === "owner" ? owner : null;
}

export async function listSiteGrants(accountId: string, name: string) {
  const project = await site.system.data.projects.get({ name });
  if (!project || !(await ownerOf(accountId, project.organizationId)))
    throw new NoProject({ project: name });
  const { id: projectId, ownership, organizationId } = project;
  const grants = await site.system.data.siteGrants.all({ where: { projectId, ownership } });
  const members = await listMembers(organizationId);
  // The directory leaves out blocked accounts.
  const active = await Array.fromAsync(
    site.system.accounts.all({ where: { id: { in: members.map((one) => one.accountId) } } }),
    ({ id }) => id,
  );
  return {
    projectId,
    ownership,
    organizationId,
    members: members.map((member) => ({
      ...member,
      isBlocked: !active.includes(member.accountId),
    })),
    grants: grants.filter(hasCurrentPermission).map(({ id, membershipId, permission }) => ({
      id,
      membershipId,
      permission,
    })),
  };
}

type Change = {
  readonly projectId: string;
  readonly ownership: number;
} & (
  | { readonly membershipId: string; readonly permission: SitePermission }
  | { readonly grantId: string }
);

export async function changeSiteGrant(account: Caller, change: Change) {
  const { projectId, ownership } = change;
  const project = await site.system.data.projects.get({ id: projectId });
  if (project?.ownership !== ownership) throw hasChanged();
  const { organizationId } = project;
  const owner = await ownerOf(account.id, organizationId);
  if (!owner) throw hasChanged();
  const grant =
    "grantId" in change ? await site.system.data.siteGrants.get({ id: change.grantId }) : change;
  if (grant?.projectId !== projectId || grant.ownership !== ownership) throw hasChanged();
  const { membershipId, permission } = grant;
  const member = await site.system.data.memberships.get(
    { id: membershipId },
    { include: { account: true } },
  );
  if (member?.organizationId !== organizationId || !member.account?.email) throw hasChanged();
  const actor = { accountId: account.id, email: account.email, deployKey: null };
  const about = `${member.account.email}, ${permission}`;
  await save(
    null,
    (data) => {
      onlyWhileOwner(data, owner);
      data.projects.update(projectId, { organizationId }, { if: { organizationId, ownership } });
      if ("grantId" in change) {
        data.siteGrants.delete(change.grantId, { forever: true });
        noteIn(data, actor, { what: "permission.revoked", project, about });
      } else {
        data.memberships.update(membershipId, { organizationId }, { if: { organizationId } });
        data.siteGrants.create(change);
        noteIn(data, actor, { what: "permission.granted", project, about });
      }
    },
    {
      ifAccountsActive:
        "grantId" in change ? [{ id: account.id }] : [{ id: account.id }, { id: member.accountId }],
    },
  );
  if ("grantId" in change && ["data.export", "data.import", "data.restore"].includes(permission))
    foundIn(await openPlatform().closeDoors(project, change.grantId));
}

/** A transfer has already invalidated this generation. Membership removal can also delete these rows. */
export async function clearSiteGrants({
  id: projectId,
  ownership,
}: Pick<Asked, "id" | "ownership">) {
  const where = { projectId, ownership };
  while (true) {
    const { items } = await site.system.data.siteGrants.list({ where, limit: changesPerBatch });
    if (!items.length) return;
    await site.system
      .batch((data) => {
        for (const { id } of items) data.siteGrants.delete(id, { forever: true });
      })
      .catch(ignore("not_found"));
  }
}
