import type { LeftWebhooks } from "@repo/cloud-projects";
import { describeLeftWebhooks } from "@repo/cloud-projects/rules";

import { endDeed } from "../deeds/note";
import { listOwners } from "../people/members";
import { mainAddressOf, openPlatform } from "../platform";
import { site } from "../site";
import { inventoryChanged } from "./admission";
import { endOwnership, usageOwner } from "./ownership";
import type { Project } from "./projects";

/** Whoever deleted it, or the owners if that person has left. */
async function findReaders({ organizationId }: Project, deletedBy: string | null) {
  const account = deletedBy === null ? null : await site.system.accounts.get({ id: deletedBy });
  return account ? [account.email] : listOwners(organizationId);
}

/**
 * Nothing of the project is left in Cloudflare, so its record goes too. The platform keeps the name
 * from others.
 */
export async function forget(projectId: string, webhooks: LeftWebhooks) {
  const project = await site.system.data.projects.get(
    { id: projectId },
    { include: { mainDomain: true } },
  );
  if (!project) return;
  const { name, mainDomain, deletedBy } = project;
  const byHand = describeLeftWebhooks(webhooks, mainAddressOf(name, mainDomain));
  if (byHand.length)
    for (const email of await findReaders(project, deletedBy))
      await site.system.email.send({
        to: email,
        subject: `${name} is deleted, and something is left to do`,
        text: [`The data of ${name} is gone for good.`, ...byHand].join("\n\n"),
        once: `deleted:${projectId}:${email}`,
      });
  const after = await openPlatform().updateUsageOwner(await usageOwner(project), {
    kind: "retire",
  });
  if (after === null) throw new Error("Could not retire the project's search ownership.");
  await site.system.batch((data) => {
    endOwnership(data, project, new Date(Math.max(site.now().getTime(), after)));
    // Its builds and rewinds go with it, and nothing may point at them then.
    data.projects.update(projectId, {
      wantedBuildId: null,
      liveBuildId: null,
      refusedBuildId: null,
      rewindId: null,
      run: null,
    });
    inventoryChanged(data);
    data.projects.delete(projectId);
  });
  // The line of a rewind has its ID.
  for (const id of [project.rewindId, project.wantedDeed]) await endDeed(id, "failed");
}
