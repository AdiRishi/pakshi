import { randomBytes } from "node:crypto";

import {
  type DeployKey,
  DeployKeyRefused,
  hashOf,
  isAllowed,
  NoProject,
  type Person,
  Refused,
} from "@repo/cloud-contract";
import { refused } from "pakshi";

import { asLongAsAllowed, noteIn } from "../deeds/note";
import { findStanding, onlyWith, type Asked } from "../people/people";
import { dropPreview } from "../projects/previews";
import type { Project } from "../projects/projects";
import { site } from "../site";
import { openLogin } from "./logins";
import { isNewUse } from "./uses";

/** So that a program that looks for secrets in code finds one, and we know a key from a login. */
const start = "pakshi_key_";

/** The key itself is only in the answer, and nobody can read it again. */
export async function addKey(project: Asked, name: string) {
  const key = `${start}${randomBytes(32).toString("base64url")}`;
  try {
    await site.system.batch((data) => {
      onlyWith(data, project.right);
      data.deployKeys.create({
        projectId: project.id,
        name,
        hash: hashOf(key),
        madeBy: project.actor.accountId,
      });
      noteIn(data, project.actor, { what: "deploy_key.made", project, about: name });
    });
  } catch (error) {
    if (refused(error, "condition", "not_found")) throw new NoProject({ project: project.name });
    if (!refused(error, "full")) throw error;
    throw new Refused({ reason: "A site has at most 10 deploy keys. End one first." });
  }
  return key;
}

export async function listKeys(projectId: string) {
  return await site.system.data.deployKeys.all({
    where: { projectId },
    orderBy: { createdAt: "asc" },
  });
}

export async function endKey(project: Asked, id: string) {
  const key = await site.system.data.deployKeys.get({ id });
  if (key?.projectId !== project.id) return;
  await asLongAsAllowed(project, () =>
    site.system.batch((data) => {
      onlyWith(data, project.right);
      data.deployKeys.delete(id, { forever: true });
      noteIn(data, project.actor, { what: "deploy_key.ended", project, about: key.name });
    }),
  );
  await dropPreview(project.id);
}

/** Whether deploy keys that somebody made go on. */
const maySend = async (accountId: string, teamId: string) => {
  const standing = await findStanding(accountId, teamId);
  return standing !== null && isAllowed(standing.role, "lead");
};

/** Ends those of a project whose maker doesn't lead its team any more. */
export async function endKeysLeftIn(project: Pick<Project, "id" | "teamId">) {
  for (const { id, madeBy } of await listKeys(project.id))
    if (!(await maySend(madeBy, project.teamId)))
      await site.system.data.deployKeys.delete(id, { forever: true });
}

/**
 * For somebody who may not be a lead any more. Whoever becomes one again gets none of their old
 * keys back.
 */
export async function endKeysOf(accountId: string) {
  const keys = site.system.data.deployKeys.all({
    where: { madeBy: accountId },
    include: { project: true },
  });
  for await (const { id, project } of keys)
    if (!project || !(await maySend(accountId, project.teamId)))
      await site.system.data.deployKeys.delete(id, { forever: true });
}

async function openKey(token: string): Promise<DeployKey> {
  const key = await site.system.data.deployKeys.get({ hash: hashOf(token) });
  if (!key) throw new DeployKeyRefused({ reason: "ended" });
  const { id: keyId, name, projectId, madeBy, usedAt } = key;
  return { keyId, name, projectId, madeBy, usedAt };
}

/** Once it is known that the key could do what somebody asked. */
export async function noteUse({ keyId, usedAt }: DeployKey) {
  if (isNewUse(usedAt)) await site.system.data.deployKeys.update(keyId, { usedAt: site.now() });
}

/** Whose login or deploy key came with a call. */
export const openCaller = async (token: string): Promise<Person | DeployKey> =>
  token.startsWith(start) ? openKey(token) : openLogin(token);
