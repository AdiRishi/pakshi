import { organization } from "@repo/cloud-contract/organization";

import { site } from "../site";
import { invitePerson } from "./members";

const only = "only";

/**
 * Makes the first team, and an administrator of whoever the secret ADMINISTRATOR names. It is asked
 * often and changes something only once for each address. So another address in the secret is the way
 * back in if no administrator can sign in any more.
 */
export async function begin() {
  const named = site.secrets.ADMINISTRATOR.trim().toLowerCase();
  const done = await site.system.data.beginnings.get({ id: only });
  if (done?.administrator === named) return;
  const { items } = await site.system.data.teams.list({ orderBy: { createdAt: "asc" }, limit: 2 });
  const teamId =
    items[0]?.id ?? (await site.system.data.teams.upsert({ name: organization.name }, {})).id;
  await invitePerson(null, {
    email: named.split("\n")[0] ?? "",
    isAdministrator: true,
    // With several teams, the administrator chooses.
    team: items.length > 1 ? null : { id: teamId, role: "lead" },
  });
  if (done) await site.system.data.beginnings.update(only, { administrator: named });
  else await site.system.data.beginnings.create({ administrator: named }, { id: only });
}
