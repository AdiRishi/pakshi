import { DeployKeyRefused, NoProject } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { endKey, listKeys, addKey } from "../../src/command/keys";
import { changeRole, listMembers } from "../../src/people/members";
import { openTeamFor } from "../../src/people/people";
import { site } from "../../src/site";
import { commandOf, invite, type Invited, local, upload } from "../cloud";

const makeLead = async ({ accountId }: Invited, teamId: string) => {
  await site.system.data.memberships.create({ accountId, teamId, role: "lead" });
  return openTeamFor(accountId, teamId, "lead");
};

it("lets a deploy key deploy its own project and read the status, and nothing else", async () => {
  const [kim, lou] = [await invite("kim"), await invite("lou")];
  const { params, projectId, visitor } = kim;
  const project = await kim.opened();
  const key = await visitor.run(() => addKey(project, "GitHub Actions"));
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
  await visitor.run(() => endKey(project, kept?.id ?? ""));
  await expect(ci((cloud) => cloud.project.status({ params }))).rejects.toThrow(DeployKeyRefused);
});

it("ends a deploy key when whoever made it isn't a lead any more", async () => {
  const [pia, boss] = [await invite("pia"), await invite("boss")];
  const { params, teamId, accountId, visitor } = pia;
  const project = await pia.opened();
  const key = await visitor.run(() => addKey(project, "CI"));
  const ci = commandOf(await local.visitor(), key);
  expect(await ci((cloud) => cloud.project.status({ params }))).toMatchObject({ name: "pia-site" });

  const setRole = (role: "developer" | "lead") =>
    visitor.run(async () => {
      const team = await openTeamFor(accountId, teamId, "developer");
      const [own] = await listMembers(teamId);
      await changeRole(
        role === "lead" ? await makeLead(boss, teamId) : team,
        team,
        own?.id ?? "",
        role,
      );
    });
  await setRole("developer");
  const isRefused = () =>
    expect(ci((cloud) => cloud.project.status({ params }))).rejects.toThrow(DeployKeyRefused);
  await isRefused();
  // Whoever comes back gets none of their old keys back.
  await setRole("lead");
  await isRefused();
});
