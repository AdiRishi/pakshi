import { AdminNeeded, NoProject, Refused } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { addProject } from "../src/projects";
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
