import { usualEmailsADay } from "@repo/cloud-contract/limits";

import { ignore } from "../data/refusals";
import { openPlatform } from "../platform";
import { site } from "../site";

/** The Engine imports the old settings only once, even after a console restore. */
export async function initializeMail() {
  const { limits, projects } = site.system.data;
  const saved = await limits.get({ id: "only" });
  if (saved?.imported) return;
  const rows = await projects.all();
  const forAll = saved?.emailsADay ?? usualEmailsADay;
  await openPlatform().initializeMail({
    forAll,
    sites: rows.map(({ id: projectId, name, emailsADay }) => ({ projectId, name, emailsADay })),
  });
  if (saved) await limits.update(saved.id, { imported: true });
  else
    await limits
      .create({ emailsADay: forAll, imported: true }, { id: "only" })
      .catch(ignore("duplicate"));
}
