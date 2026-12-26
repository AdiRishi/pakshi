import { Refused } from "@repo/cloud-contract";
import { commandVersion, commandVersionHeader } from "@repo/definition/hosting";
import type { TestVisitor } from "pakshi/testing";
import { expect, it } from "vitest";

import { listKept } from "../src/people/members";
import { addOrganization, listOrganizations } from "../src/people/people";
import { addProject } from "../src/projects/projects";
import { site } from "../src/site";
import { invite, local } from "./cloud";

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
      [commandVersionHeader]: String(commandVersion),
    },
    body: JSON.stringify({ build: `../../${olga.projectId}/builds/${build}` }),
  });
  expect(outside.status).toBe(409);
  expect(await petr.status()).toMatchObject({ working: null, refused: null });
});

it("gives a name once, and an organization only as many projects as the operator says", async () => {
  const [paul, rita] = [await invite("paul"), await invite("rita")];
  const make = ({ visitor }: typeof paul, organizationId: string, name: string) =>
    visitor.run(() => addProject(organizationId, name, "asia"));
  await expect(make(rita, rita.organizationId, "paul-site")).rejects.toThrow("is taken");
  await expect(make(rita, rita.organizationId, "admin")).rejects.toThrow(Refused);

  await local.press("organizations", "limit", paul.organizationId, { projectLimit: 2 });
  await make(paul, paul.organizationId, "paul-two");
  await expect(make(paul, paul.organizationId, "paul-three")).rejects.toThrow("as many projects");
});

it("deletes an organization with the account of the only one in it, unless it has a project", async () => {
  const leave = (visitor: TestVisitor) =>
    visitor.fetch("/pakshi/account/delete", {
      method: "POST",
      headers: { Origin: "https://site.test" },
      body: new URLSearchParams(),
    });
  const sara = await invite("sara");
  expect(await sara.visitor.run(() => listKept(sara.accountId))).toMatchObject([
    { id: sara.organizationId, first: "delete projects" },
  ]);
  expect((await leave(sara.visitor)).status).toBe(409);
  expect(await sara.status()).toMatchObject({ name: "sara-site" });

  const vera = await local.visitor({ email: "vera@example.com" });
  const id = vera.accountId ?? "";
  await vera.run(async () => addOrganization(await site.accounts.require()));
  expect(await vera.run(() => listOrganizations(id))).toHaveLength(1);
  expect(await vera.run(() => listKept(id))).toEqual([]);
  expect((await leave(vera)).status).toBe(303);
  const left = () => site.system.data.organizations.get({ madeFor: id });
  expect(await sara.visitor.run(left)).toBeNull();
});

it("tells a command that is too old to update", async () => {
  const visitor = await local.visitor();
  const answer = await visitor.fetch("/api/me", { headers: { "Pakshi-Contract": "0" } });
  expect(await answer.json()).toEqual({ _tag: "CommandTooOld" });
});
