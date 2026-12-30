import { Refused } from "@repo/cloud-contract";

import { failWith } from "../data/refusals";
import { noteIn } from "../deeds/note";
import { site } from "../site";
import { onlyWith } from "./people";
import { type By, save } from "./save";

const isTaken = (name: string) =>
  new Refused({ reason: `An organization called "${name}" already exists.` });

export async function addOrganization({ actor, right }: By, name: string) {
  const id = crypto.randomUUID();
  await site.system
    .batch((data) => {
      onlyWith(data, right);
      noteIn(data, actor, { what: "organization.made", organization: { id, name } });
      data.organizations.create({ name }, { id });
    })
    .catch(failWith(() => isTaken(name), "duplicate"));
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
