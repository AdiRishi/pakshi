import { AdminNeeded, NoProject } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import {
  changeRole,
  inviteToOrganization,
  inviteToProject,
  listMembers,
  removeMember,
} from "../src/people/members";
import { addOrganization, listOrganizations } from "../src/people/people";
import { site } from "../src/site";
import { invite, local, login } from "./cloud";

/** What a page does for somebody who was invited: they sign in, and open it. */
async function arrive(email: string) {
  const visitor = await local.visitor({ email });
  await visitor.run(async () => addOrganization(await site.accounts.require()));
  return { visitor, ...(await login(visitor, "a laptop")) };
}

it("lets a developer deploy, an admin do everything, and nobody else anything", async () => {
  const [asha, jon] = [await invite("asha"), await invite("jon")];
  const { params, organizationId, visitor } = asha;
  await asha.deploy("one");
  await visitor.run(() =>
    inviteToOrganization({ id: organizationId, name: "Asha's sites" }, "asha@example.com", {
      email: "ravi@example.com",
      role: "developer",
    }),
  );
  const invitation = (await local.emails()).findLast(({ to }) => to === "ravi@example.com");
  expect(invitation?.text).toContain("/organizations/");
  const ravi = await arrive("ravi@example.com");
  expect(await ravi.visitor.run(() => listOrganizations(ravi.visitor.accountId ?? ""))).toEqual([
    expect.objectContaining({ id: organizationId, role: "developer" }),
  ]);

  const statusFor = ({ ask }: Pick<typeof ravi, "ask">) =>
    ask((cloud) => cloud.project.status({ params }));
  const linkFor = ({ ask }: Pick<typeof ravi, "ask">) =>
    ask((cloud) => cloud.project.ownerLink({ params, payload: { email: "me@example.com" } }));
  expect((await statusFor(ravi)).live?.release).toBe(1);
  await expect(linkFor(ravi)).rejects.toThrow(AdminNeeded);
  await expect(ravi.ask((cloud) => cloud.deletion.start({ params }))).rejects.toThrow(AdminNeeded);
  expect((await linkFor(asha)).url).toMatch(/^https:\/\/asha-site\.studio\.example\//u);
  await expect(statusFor(jon)).rejects.toThrow(NoProject);

  const [, member] = await visitor.run(() => listMembers(organizationId));
  await visitor.run(() => changeRole(organizationId, member?.id ?? "", "admin"));
  expect(await linkFor(ravi)).toHaveProperty("url");
  await visitor.run(() => removeMember(organizationId, member?.id ?? ""));
  await expect(statusFor(ravi)).rejects.toThrow(NoProject);
});

it("shows somebody who was invited to one project that one alone", async () => {
  const mia = await invite("mia");
  await mia.visitor.run(() =>
    inviteToProject(
      { id: mia.projectId, name: "mia-site", organizationId: mia.organizationId },
      "mia@example.com",
      { email: "ben@example.com", role: "admin" },
    ),
  );
  const other = await mia.visitor.run(() =>
    site.system.data.projects.create({ organizationId: mia.organizationId, name: "mia-secret" }),
  );
  const ben = await arrive("ben@example.com");
  expect(await ben.ask((cloud) => cloud.account.projects())).toEqual([{ name: "mia-site" }]);
  await expect(
    ben.ask((cloud) => cloud.project.status({ params: { project: other.name } })),
  ).rejects.toThrow(NoProject);
});

it("always keeps an admin, also when two leave at the same moment", async () => {
  const ada = await invite("ada");
  const { organizationId, visitor } = ada;
  const [own] = await visitor.run(() => listMembers(organizationId));
  await expect(visitor.run(() => removeMember(organizationId, own?.id ?? ""))).rejects.toThrow(
    "needs an admin",
  );
  await visitor.run(() =>
    inviteToOrganization({ id: organizationId, name: "Ada's sites" }, "ada@example.com", {
      email: "eve@example.com",
      role: "admin",
    }),
  );
  const both = await visitor.run(() => listMembers(organizationId));
  expect(both).toHaveLength(2);
  await visitor.run(() =>
    Promise.allSettled(both.map(({ id }) => removeMember(organizationId, id))),
  );
  expect(await visitor.run(() => listMembers(organizationId))).toEqual([
    expect.objectContaining({ role: "admin" }),
  ]);
});
