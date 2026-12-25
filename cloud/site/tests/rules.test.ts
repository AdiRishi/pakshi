import { AdminNeeded, NoProject, Refused } from "@repo/cloud-contract";
import { expect, it, onTestFinished, vi } from "vitest";

import { addProject } from "../src/projects";
import { site } from "../src/site";
import { before, invite, local } from "./cloud";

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

it("goes back to the release that visitors have, also if nobody had written it down", async () => {
  const kate = await invite("kate");
  await kate.deploy("one");
  const broken = await kate.upload("broken");
  // The run of the second build has given it to visitors, and hears then that it isn't wanted.
  before("/deploy/activate", () => kate.want(broken));
  await kate.deploy("two");
  await local.advance("3 minutes");

  expect(await kate.page()).toBe("two");
  const status = await kate.status();
  expect(status).toMatchObject({ live: { release: 2 }, working: null, refused: { build: broken } });
  expect(status.earlier.map(({ release }) => release)).toEqual([1]);
});

it("brings a site back after a suspension, also if what was wanted is refused", async () => {
  const lars = await invite("lars");
  await lars.deploy("one");
  await lars.want(await lars.upload("broken"));
  await local.press("projects", "suspend", lars.projectId);
  await local.advance("3 minutes");
  expect(await lars.page()).toBeNull();

  await local.press("projects", "bring-back", lars.projectId);
  await local.advance("0 minutes");
  expect(await lars.page()).toBe("one");
  expect(await lars.status()).toMatchObject({
    working: null,
    refused: { reason: expect.stringContaining("page") },
  });
});

it("deploys only what was uploaded for the same project", async () => {
  const [olga, petr] = [await invite("olga"), await invite("petr")];
  const build = await olga.deploy("one");
  await expect(petr.want(build)).rejects.toThrow("has no build");
  // The command wouldn't send this, but its login works without the command.
  const outside = await petr.visitor.fetch("/api/projects/petr-site/deploy", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${petr.token}`,
      "Content-Type": "application/json",
      "Pakshi-Contract": "1",
    },
    body: JSON.stringify({ build: `../../${olga.projectId}/builds/${build}` }),
  });
  expect(outside.status).toBe(409);
  expect(await petr.status()).toMatchObject({ working: null, refused: null });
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
    visitor.run(() => addProject(organizationId, name));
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

it("tells a command that is too old to update", async () => {
  const visitor = await local.visitor();
  const answer = await visitor.fetch("/api/me", { headers: { "Pakshi-Contract": "0" } });
  expect(await answer.json()).toEqual({ _tag: "CommandTooOld" });
});
