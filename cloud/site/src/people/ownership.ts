import { Refused } from "@repo/cloud-contract";
import type { BatchOf, RecordOf } from "pakshi";

import { site } from "../site";
import { isExpected } from "./invitations";
import { hasChanged } from "./save";

type Batch = BatchOf<typeof site.system>;
type Membership = RecordOf<typeof site.system.data.memberships>;

/** Removal must see every new membership, including one added after it read the account's roles. */
export async function membershipChange(accountId: string, returningFrom?: string) {
  const current = await site.system.data.membershipRevisions.get({ accountId });
  if (current?.removalId && current.removalId !== returningFrom) throw hasChanged();
  return (data: Batch, removalId: string | null = current?.removalId ?? null) => {
    const revision = crypto.randomUUID();
    if (current)
      data.membershipRevisions.update(
        current.id,
        { revision, removalId },
        { if: { revision: current.revision } },
      );
    else data.membershipRevisions.create({ accountId, revision, removalId });
  };
}

/** Check the same successor again when the departure commits. */
export async function keepOwner(member: Membership) {
  if (member.role !== "owner") return;
  const { organizationId, accountId } = member;
  const owners = site.system.data.memberships.all({
    where: { organizationId, role: "owner", accountId: { not: accountId } },
  });
  for await (const { id, accountId: successor } of owners) {
    const account = await site.system.accounts.get({ id: successor });
    if (!account || isExpected(account)) continue;
    return (data: Batch) =>
      data.memberships.update(id, { role: "owner" }, { if: { role: "owner", organizationId } });
  }
  const organization = await site.system.data.organizations.get({ id: organizationId });
  if (!organization) throw hasChanged();
  throw new Refused({
    reason: `Make another member an owner of ${organization.name} first. They must have signed in to the console.`,
  });
}
