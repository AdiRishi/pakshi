import { Refused } from "@repo/cloud-contract";
import { describeLeftWebhooks, type LeftWebhooks } from "@repo/cloud-projects";
import { refused } from "pakshi";

import { mainAddressOf } from "./domains";
import { listMembers } from "./members";
import { limitTo } from "./platform";
import { isFull, type Project } from "./projects";
import { site } from "./site";
import { start } from "./wanted";

const week = 7 * 24 * 60 * 60 * 1000;

/** Takes the project offline now, and says when its data goes. */
export async function deleteProject({ id }: Project, accountId: string) {
  const project = await site.data.projects.get(id);
  if (project?.dataGoesAt) return project.dataGoesAt;
  await limitTo(10, "deletion", id);
  const dataGoesAt = new Date(site.now().getTime() + week);
  await start(id, { dataGoesAt, deletedBy: accountId, trouble: null });
  return dataGoesAt;
}

export async function cancelDeletion({ id, name }: Project) {
  await limitTo(10, "deletion", id);
  try {
    await start(
      id,
      { dataGoesAt: null, deletedBy: null, trouble: null },
      { if: { dataGoesAt: { gt: site.now() } } },
    );
  } catch (error) {
    if (refused(error, "condition"))
      throw new Refused({ reason: `The data of ${name} is gone, so it can't come back.` });
    if (refused(error, "full")) throw isFull();
    throw error;
  }
}

/** For the projects whose week is over. */
export async function deleteForGood() {
  const over = { dataGoesAt: { lte: site.now() }, run: null };
  for await (const { id } of site.data.projects.all({ where: over })) await start(id);
}

/** Whoever deleted it, or the admins if that person has left. */
async function findReaders(deletedBy: string | null, organizationId: string) {
  const account = deletedBy === null ? null : await site.accounts.get(deletedBy);
  if (account) return [account];
  return (await listMembers(organizationId)).filter(({ role }) => role === "admin");
}

/**
 * Nothing of the project is left in Cloudflare, so its record goes too. The platform keeps the name
 * from others.
 */
export async function forget(projectId: string, webhooks: LeftWebhooks) {
  const project = await site.data.projects.get(projectId, { include: { mainDomain: true } });
  if (!project) return;
  const { name, mainDomain, deletedBy, organizationId } = project;
  const byHand = describeLeftWebhooks(webhooks, mainAddressOf(name, mainDomain));
  if (byHand.length)
    for (const { email } of await findReaders(deletedBy, organizationId))
      await site.email.send({
        to: email,
        subject: `${name} is deleted, and something is left to do`,
        text: [`The data of ${name} is gone for good.`, ...byHand].join("\n\n"),
        once: `deleted:${projectId}:${email}`,
      });
  await site.batch((data) => {
    // Its builds go with it, and nothing may point at them then.
    data.projects.update(projectId, {
      wantedBuildId: null,
      liveBuildId: null,
      refusedBuildId: null,
      run: null,
    });
    data.projects.delete(projectId);
  });
}
