import { ignore } from "../data/refusals";
import { site } from "../site";
import { invitePerson } from "./members";

const only = "only";

/**
 * Recovery adds a new ID after the address so it can restore a former administrator without
 * undoing a later removal.
 */
export async function begin() {
  const named = site.secrets.ADMINISTRATOR.trim().toLowerCase();
  const done = await site.system.data.beginnings.get({ id: only });
  if (done?.administrator === named) return;
  await invitePerson(null, {
    email: named.split("\n")[0] ?? "",
    isAdministrator: true,
    organization: null,
  });
  // The first request and the scheduled job can finish the same appointment together.
  if (done) await site.system.data.beginnings.update(only, { administrator: named });
  else
    await site.system.data.beginnings
      .create({ administrator: named }, { id: only })
      .catch(ignore("duplicate"));
}
