import { randomBytes } from "node:crypto";

import { type DeployKey, DeployKeyRefused, hashOf, type Person } from "@repo/cloud-contract";

import { failWith } from "../data/refusals";
import { asLongAsAllowed, noteIn } from "../deeds/note";
import { delegated, onlyForCaller, requireGrant, checkCaller, type Asked } from "../people/people";
import { retiringPreviews } from "../projects/previews";
import { site } from "../site";
import { openLogin } from "./logins";
import { isNewUse } from "./uses";

/** So that a program that looks for secrets in code finds one, and we know a key from a login. */
const start = "pakshi_key_";

/** The key itself is only in the answer, and nobody can read it again. */
export async function addKey(project: Asked, name: string) {
  const key = `${start}${randomBytes(32).toString("base64url")}`;
  await asLongAsAllowed(project, () =>
    site.system.batch((data) => {
      onlyForCaller(data, project);
      data.deployKeys.create({
        projectId: project.id,
        name,
        hash: hashOf(key),
        madeBy: project.actor.accountId,
        grantId: requireGrant(project, "deployKeys.manage").id,
        permissions: delegated(project, "key"),
      });
      noteIn(data, project.actor, { what: "deploy_key.made", project, about: name });
    }),
  ).catch(failWith("A site has at most 10 deploy keys. End one first.", "full"));
  await checkCaller(project);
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
  const previews = await retiringPreviews(project);
  await asLongAsAllowed(project, () =>
    site.system.batch((data) => {
      previews.save(data);
      onlyForCaller(data, project);
      data.deployKeys.delete(id, { forever: true });
      noteIn(data, project.actor, { what: "deploy_key.ended", project, about: key.name });
    }),
  );
  await previews.clear();
}

async function openKey(token: string): Promise<DeployKey> {
  const key = await site.system.data.deployKeys.get({ hash: hashOf(token) });
  if (!key) throw new DeployKeyRefused({ reason: "ended" });
  const { id: keyId, name, projectId, madeBy, usedAt, permissions, grantId } = key;
  return { keyId, name, projectId, madeBy, usedAt, permissions, grantId };
}

/** Once it is known that the key could do what somebody asked. */
export async function noteUse({ keyId, usedAt }: DeployKey) {
  if (isNewUse(usedAt)) await site.system.data.deployKeys.update(keyId, { usedAt: site.now() });
}

/** Whose login or deploy key came with a call. */
export const openCaller = async (token: string): Promise<Person | DeployKey> =>
  token.startsWith(start) ? openKey(token) : openLogin(token);
