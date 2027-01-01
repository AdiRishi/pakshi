import { Refused } from "@repo/cloud-contract";
import { installationSettings } from "@repo/cloud-contract/installation-settings";
import type { Account } from "pakshi";

import { failWith } from "../data/refusals";
import { noteIn } from "../deeds/note";
import { site } from "../site";
import { membershipChange } from "./ownership";
import { onlyWith, openAsAdministrator } from "./people";
import { type By, save } from "./save";

const isTaken = (name: string) =>
  new Refused({ reason: `An organization called "${name}" already exists.` });

export async function addOrganization(account: Pick<Account, "id" | "email">, name: string) {
  const by = installationSettings.join === "anyone" ? null : await openAsAdministrator(account);
  const id = crypto.randomUUID();
  const actor = { accountId: account.id, email: account.email, deployKey: null };
  const change = await membershipChange(actor.accountId);
  await save(
    by,
    (data) => {
      data.organizations.create({ name }, { id });
      change(data);
      data.memberships.create({ organizationId: id, accountId: actor.accountId, role: "owner" });
      noteIn(data, actor, { what: "organization.made", organization: { id, name }, role: "owner" });
    },
    {
      ifAccountsActive: [{ id: account.id, verifiedEmail: account.email }],
      isThere: () => isTaken(name),
    },
  );
  return id;
}

export async function renameOrganization({ actor, right }: By, id: string, name: string) {
  await site.system
    .batch((data) => {
      onlyWith(data, right);
      data.organizations.update(id, { name });
      noteIn(data, actor, { what: "organization.renamed", organization: { id, name } });
    })
    .catch(failWith(() => isTaken(name), "duplicate"));
}

/** Members keep their console accounts. The database refuses it for an organization that still has a project. */
export async function deleteOrganization(by: By, id: string) {
  const organization = await site.system.data.organizations.get({ id });
  if (!organization) return;
  await save(by, (data) => {
    data.organizations.delete(id, { forever: true });
    noteIn(data, by.actor, { what: "organization.deleted", organization });
  }).catch(
    failWith(
      `${organization.name} still has sites. Move them to another organization first. Deleted sites still belong to this organization until Pakshi removes their data after a week.`,
      "in_use",
    ),
  );
}
