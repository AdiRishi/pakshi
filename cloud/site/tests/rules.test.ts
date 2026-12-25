import { AdminNeeded, NoProject, Refused } from "@repo/cloud-contract";
import { expect, it, onTestFinished, vi } from "vitest";

import { makeProject } from "../src/projects";
import { site } from "../src/site";
import { invite, local } from "./cloud";

it("lets a developer deploy, an admin do everything, and nobody else anything", async () => {
  const [asha, ravi, jon] = [await invite("asha"), await invite("ravi"), await invite("jon")];
  const { params, organizationId } = asha;
  const { id: membership } = await ravi.visitor.run(() =>
    site.data.memberships.create({ accountId: ravi.accountId, organizationId, role: "developer" }),
  );
  await asha.deploy("one");
  const statusFor = ({ ask }: typeof asha) => ask((cloud) => cloud.project.status({ params }));
  const linkFor = ({ ask }: typeof asha) =>
    ask((cloud) => cloud.project.ownerLink({ params, payload: { email: "me@example.com" } }));

  expect((await statusFor(ravi)).live?.release).toBe(1);
  await expect(linkFor(ravi)).rejects.toThrow(AdminNeeded);
  expect((await linkFor(asha)).url).toMatch(/^https:\/\/asha-site\.studio\.example\//u);
  await expect(statusFor(jon)).rejects.toThrow(NoProject);

  await ravi.visitor.run(() => site.data.memberships.delete(membership));
  await expect(statusFor(ravi)).rejects.toThrow(NoProject);
});

it("starts a run again that died, and tells the operator what the platform failed at", async () => {
  const nina = await invite("nina");
  const build = await nina.deploy("one");
  // As it is when the Worker stops right after a deployment was written down.
  await nina.visitor.run(async () => {
    const { id } = await site.data.builds.upsert(
      { projectId: nina.projectId, hash: build },
      { deployedBy: nina.accountId, deployedAt: site.now() },
    );
    await site.data.projects.update(nina.projectId, {
      wantedBuildId: id,
      suspended: true,
      run: "died",
      progressAt: site.now(),
    });
  });
  expect(await nina.page()).toBe("one");
  await local.advance("7 minutes");
  expect(await nina.page()).toBeNull();

  const works = globalThis.fetch;
  onTestFinished(() => void vi.stubGlobal("fetch", works));
  vi.stubGlobal("fetch", async () =>
    Response.json({ success: false, errors: [{ code: 10000, message: "No" }] }, { status: 403 }),
  );
  await local.press("projects", "bring-back", nina.projectId);
  const readTrouble = () =>
    nina.visitor.run(async () => (await site.data.projects.get(nina.projectId))?.trouble);
  expect(await readTrouble()).toEqual(expect.any(String));
  vi.stubGlobal("fetch", works);
  await local.advance("2 minutes");
  expect(await nina.page()).toBe("one");
  expect(await readTrouble()).toBeNull();
});

it("takes a suspended project offline, and lets nobody deploy it", async () => {
  const omar = await invite("omar");
  await omar.deploy("one");
  await local.press("projects", "suspend", omar.projectId);
  expect(await omar.page()).toBeNull();
  await expect(omar.deploy("two")).rejects.toThrow("suspended");
  await local.press("projects", "bring-back", omar.projectId);
  expect(await omar.page()).toBe("one");
});

it("gives a name once, and an organization only as many projects as the operator says", async () => {
  const [paul, rita] = [await invite("paul"), await invite("rita")];
  const make = ({ visitor }: typeof paul, organizationId: string, name: string) =>
    visitor.run(() => makeProject(organizationId, name));
  await expect(make(rita, rita.organizationId, "paul-site")).rejects.toThrow("is taken");
  await expect(make(rita, rita.organizationId, "admin")).rejects.toThrow(Refused);

  await local.press("organizations", "limit", paul.organizationId, { projectLimit: 2 });
  await make(paul, paul.organizationId, "paul-two");
  await expect(make(paul, paul.organizationId, "paul-three")).rejects.toThrow("as many projects");
});

it("keeps the account of an organization's admin", async () => {
  const sara = await invite("sara");
  const answer = await sara.visitor.fetch("/pakshi/account/delete", {
    method: "POST",
    headers: { Origin: "https://site.test" },
    body: new URLSearchParams(),
  });
  expect(answer.status).toBe(409);
});
