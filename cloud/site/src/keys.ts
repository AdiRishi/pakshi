import { randomBytes } from "node:crypto";

import {
  type DeployKey,
  DeployKeyRefused,
  hashOf,
  type Person,
  Refused,
} from "@repo/cloud-contract";
import { refused } from "pakshi";

import { openLogin } from "./logins";
import type { Project } from "./projects";
import { site } from "./site";

/** So that a program that looks for secrets in code finds one, and we know a key from a login. */
const start = "pakshi_key_";
const hour = 60 * 60 * 1000;

/** The key itself is only in the answer, and nobody can read it again. */
export async function addKey(project: Project, name: string, madeBy: string) {
  const key = `${start}${randomBytes(32).toString("base64url")}`;
  try {
    await site.data.deployKeys.create({ projectId: project.id, name, hash: hashOf(key), madeBy });
  } catch (error) {
    if (!refused(error, "full")) throw error;
    throw new Refused({ reason: "A project has at most 10 deploy keys. End one first." });
  }
  return key;
}

export async function listKeys(projectId: string) {
  const { items } = await site.data.deployKeys.list({
    where: { projectId },
    orderBy: { createdAt: "asc" },
    limit: 100,
  });
  return items;
}

export async function endKey(projectId: string, id: string) {
  const key = await site.data.deployKeys.get(id);
  if (key?.projectId === projectId) await site.data.deployKeys.delete(id, { forever: true });
}

async function openKey(token: string): Promise<DeployKey> {
  const key = await site.data.deployKeys.get({ hash: hashOf(token) });
  if (!key) throw new DeployKeyRefused({ reason: "ended" });
  const { id, name, projectId, madeBy, usedAt } = key;
  const now = site.now();
  // A deployment asks every second, and nobody needs to know it so exactly.
  if (!usedAt || usedAt.getTime() < now.getTime() - hour)
    await site.data.deployKeys.update(id, { usedAt: now });
  return { key: id, name, projectId, madeBy };
}

/** Whose login or deploy key came with a call. */
export const openCaller = async (token: string): Promise<Person | DeployKey> =>
  token.startsWith(start) ? openKey(token) : openLogin(token);

/** Who answers for it. For a key, that is whoever made it. */
export const accountIdOf = (caller: Person | DeployKey) =>
  "key" in caller ? caller.madeBy : caller.account.id;
