import { NoProject, type SitePermission } from "@repo/cloud-contract";
import type { Account } from "pakshi";

import { noteIn } from "../deeds/note";
import { site } from "../site";
import { onlyWhileOwner } from "./ownership";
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
  const grants = site.system.data.siteGrants.all({ where: { projectId, ownership } });
  return {
    projectId,
    ownership,
    organizationId,
    grants: await Array.fromAsync(grants, ({ id, membershipId, permission }) => ({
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
        data.siteGrants.create({ membershipId, permission, projectId, ownership });
        noteIn(data, actor, { what: "permission.granted", project, about });
      }
    },
    { ifAccountsActive: [{ id: account.id }, { id: member.accountId }] },
  );
}
