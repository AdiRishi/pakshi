import { DeployKeyRefused, NoProject } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { endKey, listKeys, addKey } from "../src/command/keys";
import { changeRole, inviteToOrganization, listMembers } from "../src/people/members";
import { commandOf, invite, local, upload } from "./cloud";

it("lets a deploy key deploy its own project and read the status, and nothing else", async () => {
  const [kim, lou] = [await invite("kim"), await invite("lou")];
  const { params, projectId, organizationId, accountId, visitor } = kim;
  const project = { id: projectId, name: "kim-site", organizationId };
  const key = await visitor.run(() => addKey(project, "GitHub Actions", accountId));
  const ci = commandOf(await local.visitor(), key);

  const build = await upload(ci, params, "one");
  await ci((cloud) => cloud.project.deploy({ params, payload: { build } }));
  await local.advance("0 minutes");
  expect(await kim.page()).toBe("one");
  await kim.deploy("two");
  expect((await ci((cloud) => cloud.project.status({ params }))).earlier).toEqual([
    expect.objectContaining({ release: 1, by: "deploy key GitHub Actions" }),
  ]);

  await expect(ci((cloud) => cloud.secrets.list({ params }))).rejects.toThrow("can only deploy");
  await expect(ci((cloud) => cloud.deletion.start({ params }))).rejects.toThrow("can only deploy");
  await expect(ci((cloud) => cloud.data.openImportDoor({ params }))).rejects.toThrow(
    "can only deploy",
  );
  await expect(ci((cloud) => cloud.data.planBackup({ params }))).rejects.toThrow("can only deploy");
  await expect(ci((cloud) => cloud.data.openRestoreDoor({ params }))).rejects.toThrow(
    "can only deploy",
  );
  await expect(ci((cloud) => cloud.account.projects())).rejects.toThrow("can only deploy");
  await expect(ci((cloud) => cloud.project.status({ params: lou.params }))).rejects.toThrow(
    NoProject,
  );

  const [kept] = await visitor.run(() => listKeys(projectId));
  expect(kept).toMatchObject({ name: "GitHub Actions", usedAt: expect.any(Date) });
  expect(JSON.stringify(kept)).not.toContain(key);
  await visitor.run(() => endKey(projectId, kept?.id ?? ""));
  await expect(ci((cloud) => cloud.project.status({ params }))).rejects.toThrow(DeployKeyRefused);
});

it("ends a deploy key when whoever made it isn't an admin any more", async () => {
  const pia = await invite("pia");
  const { params, projectId, organizationId, accountId, visitor } = pia;
  const project = { id: projectId, name: "pia-site", organizationId };
  const key = await visitor.run(() => addKey(project, "CI", accountId));
  const ci = commandOf(await local.visitor(), key);
  expect(await ci((cloud) => cloud.project.status({ params }))).toMatchObject({ name: "pia-site" });

  await visitor.run(async () => {
    const organization = { id: organizationId, name: "Pia" };
    await inviteToOrganization(organization, "pia@example.com", {
      email: "successor@example.com",
      role: "admin",
    });
    const own = (await listMembers(organizationId)).find((one) => one.accountId === accountId);
    await changeRole(organizationId, own?.id ?? "", "developer");
  });
  const isRefused = () =>
    expect(ci((cloud) => cloud.project.status({ params }))).rejects.toThrow(DeployKeyRefused);
  await isRefused();
  // Whoever comes back gets none of their old keys back.
  await visitor.run(async () => {
    const own = (await listMembers(organizationId)).find((one) => one.accountId === accountId);
    await changeRole(organizationId, own?.id ?? "", "admin");
  });
  await isRefused();
});
