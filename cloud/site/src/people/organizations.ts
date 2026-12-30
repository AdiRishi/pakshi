import { Refused } from "@repo/cloud-contract";

import { failWith } from "../data/refusals";
import { noteIn } from "../deeds/note";
import { site } from "../site";
import { membershipChange } from "./ownership";
import { onlyWith } from "./people";
import { type By, save } from "./save";

const isTaken = (name: string) =>
  new Refused({ reason: `An organization called "${name}" already exists.` });

export async function addOrganization(by: By, name: string) {
  const id = crypto.randomUUID();
  const { actor } = by;
  const change = await membershipChange(actor.accountId);
  await save(
    by,
    (data) => {
      data.organizations.create({ name }, { id });
      change(data);
      data.memberships.create({ organizationId: id, accountId: actor.accountId, role: "owner" });
      noteIn(data, actor, { what: "organization.made", organization: { id, name }, role: "owner" });
    },
    { isThere: () => isTaken(name) },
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
