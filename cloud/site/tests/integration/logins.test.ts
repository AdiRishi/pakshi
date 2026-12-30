import {
  connectAddress,
  hashOf,
  LoginNeeded,
  NoProject,
  type ProjectGrant,
  Refused,
} from "@repo/cloud-contract";
import type { TestVisitor } from "pakshi/testing";
import { expect, it } from "vitest";

import { connection } from "../../src/command/connection";
import { allowComputer, listComputers } from "../../src/command/logins";
import {
  connectProject,
  disconnectComputer,
  openComputers,
  openProjectConnection,
} from "../../src/pages/frame";
import { addMember, openOrganization, setRole, takeOut } from "../../src/pages/people";
import { openPerson } from "../../src/people/list";
import { site } from "../../src/site";
import { accept, grant, give, commandOf, invite, join, local, upload } from "../cloud";

async function requestLogin(visitor: TestVisitor, project: string) {
  const secret = crypto.randomUUID();
  const link = connectAddress("https://site.test", { secret, project, hostname: "Workshop" });
  const request = connection.parse(Object.fromEntries(new URL(link).searchParams));
  if (request.project !== project) throw new Error("Missing project on approval page");
  const { organization, site: target } = await visitor.run(() =>
    openProjectConnection({ project }),
  );
  const approve = (access?: ProjectGrant["access"]) =>
    visitor.run(() => connectProject({ ...request, ...target, ...(access && { access }) }));
  const finish = commandOf(await local.visitor());
  return {
    organization,
    approve,
    finish: (code: string, name?: string) =>
      finish((cloud) =>
        cloud.login.finish({ payload: { secret, code, ...(name && { project: name }) } }),
      ),
  };
}

async function connect(visitor: TestVisitor, project: string, access?: ProjectGrant["access"]) {
  const request = await requestLogin(visitor, project);
  const code = await request.approve(access);
  if (!code.ok) throw new Error(code.message);
  const login = await request.finish(code.value, project);
  return { grant: login.grant, ask: commandOf(await local.visitor(), login.token) };
}

/** The computers that somebody sees on their account, and an administrator on their page. */
async function computersOf(visitor: TestVisitor) {
  const names = (computers: readonly { readonly computer: string }[]) =>
    computers.map(({ computer }) => computer).toSorted();
  const own = await visitor.run(() => openComputers());
  const person = await visitor.run(() => openPerson(visitor.accountId ?? ""));
  return { account: names(own.computers), person: names(person.computers) };
}
const only = (...computers: readonly string[]) => ({ account: computers, person: computers });

it("lets a default login review and end builds only on its project without changing production", async () => {
  const tea = await invite("tea");
  const { visitor, params } = tea;
  await tea.deploy("one");
  const { grant, ask } = await connect(visitor, params.project);
  expect(grant).toEqual({ project: "tea-site", access: "preview" });
  const build = await upload(ask, params, "two");
  expect(await ask((cloud) => cloud.source.open({ params }))).toEqual({ newest: null });
  const command = { params, payload: { build } };
  await expect(ask((cloud) => cloud.project.deploy(command))).rejects.toThrow(Refused);
  const { id, address } = await ask((cloud) => cloud.project.preview(command));
  expect(await ask((cloud) => cloud.project.previews({ params }))).toMatchObject([
    { id, build, address },
  ]);
  await expect(
    ask((cloud) => cloud.project.previews({ params: { project: "other-site" } })),
  ).rejects.toThrow(NoProject);
  await ask((cloud) => cloud.project.endPreview({ params: { ...params, preview: id } }));
  expect((await fetch(address)).status).toBe(404);
  await expect(ask((cloud) => cloud.project.status({ params }))).rejects.toThrow(Refused);
  expect(await tea.page()).toBe("one");
});

it("lets a member publish the approved project and disconnect just that computer", async () => {
  const tea = await invite("chamomile");
  const { params } = tea;
  const colleague = await join(tea, "bea@example.com", "member", ["site.read", "releases.deploy"]);
  const { visitor } = colleague;
  const { ask } = await connect(visitor, params.project, "production");
  const build = await upload(ask, params, "one");
  await ask((cloud) => cloud.project.deploy({ params, payload: tea.saved(build) }));
  await local.advance("0 minutes");
  expect(await tea.page()).toBe("one");
  expect(await ask((cloud) => cloud.project.status({ params }))).toMatchObject({ live: { build } });
  const { computers } = await visitor.run(() => openComputers());
  const scoped = computers.find(({ computer }) => computer === "Workshop");
  expect(scoped?.grant).toEqual({ project: "chamomile-site", access: "production" });
  if (!scoped) throw new Error("Missing project login");
  await visitor.run(() => disconnectComputer({ id: scoped.id }));
  await expect(ask((cloud) => cloud.account.me())).rejects.toThrow(LoginNeeded);
  expect(await colleague.ask((cloud) => cloud.account.me())).toEqual({
    email: "bea@example.com",
    grant: null,
  });
});

it("keeps the rest of an owner's work out of a production login", async () => {
  const tea = await invite("oolong");
  const other = await invite("coffee");
  const { params, visitor } = tea;
  await join(other, "oolong@example.com", "owner", ["site.read"]);
  expect(await tea.ask((cloud) => cloud.account.projects())).toEqual([
    { name: "coffee-site" },
    { name: "oolong-site" },
  ]);
  const build = await tea.deploy("one");
  const second = await tea.upload("two");
  const commit = "b".repeat(40);
  await tea.ask((cloud) => cloud.project.deploy({ params, payload: tea.saved(second, commit) }));
  await local.advance("0 minutes");
  const source = { params, payload: { release: null } };
  expect((await tea.ask((cloud) => cloud.source.find(source))).commit).toBe(commit);
  const preview = await tea.ask((cloud) => cloud.project.preview({ params, payload: { build } }));
  expect((await tea.status()).previews[0]?.address).toBe(preview.address);
  const { ask } = await connect(visitor, params.project, "production");
  expect(await ask((cloud) => cloud.project.status({ params }))).toMatchObject({
    live: { release: 2 },
    previews: [{ id: preview.id, address: preview.address }],
    earlier: [],
  });
  expect(await ask((cloud) => cloud.account.projects())).toEqual([{ name: "oolong-site" }]);
  await expect(ask((cloud) => cloud.project.status({ params: other.params }))).rejects.toThrow(
    NoProject,
  );
  await expect(
    ask((cloud) => cloud.project.rollBack({ params, payload: { release: null } })),
  ).rejects.toThrow(Refused);
  await expect(ask((cloud) => cloud.data.planBackup({ params }))).rejects.toThrow(Refused);
  await expect(ask((cloud) => cloud.secrets.list({ params }))).rejects.toThrow(Refused);
  await expect(ask((cloud) => cloud.source.find(source))).rejects.toThrow(Refused);
});

it("finishes a project request only for the name on its approval page", async () => {
  const { visitor, params } = await invite("green");
  const request = await requestLogin(visitor, params.project);
  const code = await request.approve();
  if (!code.ok) throw new Error(code.message);
  await expect(request.finish(code.value)).rejects.toThrow(Refused);
  await expect(request.finish(code.value, "black-site")).rejects.toThrow(Refused);
  const { token } = await request.finish(code.value, params.project);
  const ask = commandOf(await local.visitor(), token);
  expect(await ask((cloud) => cloud.account.me())).toEqual({
    email: "green@example.com",
    grant: { project: "green-site", access: "preview" },
  });
  await ask((cloud) => cloud.account.logout());
  await expect(ask((cloud) => cloud.account.me())).rejects.toThrow(LoginNeeded);
});

it("ends outstanding approvals and logins even when a project moves back to the same organization", async () => {
  const { visitor, params, ask } = await invite("jasmine");
  const other = await invite("orchard");
  await join(other, "jasmine@example.com", "owner");
  const review = await requestLogin(visitor, params.project);
  expect(review.organization).toBe("Organization of jasmine");
  const pending = await requestLogin(visitor, params.project);
  const code = await pending.approve("production");
  if (!code.ok) throw new Error(code.message);
  const login = await connect(visitor, params.project, "production");
  expect(await computersOf(visitor)).toEqual(only("Workshop", "a laptop", "jasmine's laptop"));
  const move = (organization: string) =>
    ask((cloud) => cloud.transfer.start({ params, payload: { organization } }));
  expect((await move("Organization of orchard")).hasMoved).toBe(true);
  await expect(login.ask((cloud) => cloud.project.status({ params }))).rejects.toThrow(LoginNeeded);
  expect(await computersOf(visitor)).toEqual(only("a laptop", "jasmine's laptop"));
  expect((await move("Organization of jasmine")).hasMoved).toBe(true);
  expect(await computersOf(visitor)).toEqual(only("a laptop", "jasmine's laptop"));
  expect((await review.approve()).ok).toBe(false);
  await expect(pending.finish(code.value, params.project)).rejects.toThrow(Refused);
  await expect(login.ask((cloud) => cloud.account.projects())).rejects.toThrow(LoginNeeded);
  await give(visitor, params.project, ["previews.create"]);
  expect((await connect(visitor, params.project)).grant?.project).toBe("jasmine-site");
});

it("does not restore a project login when a former member rejoins", async () => {
  const tea = await invite("verbena");
  const { visitor, organizationId: organization, params } = tea;
  const email = "sam@example.com";
  const colleague = await join(tea, email, "member", ["previews.create"]);
  const login = await connect(colleague.visitor, params.project);
  const { members } = await visitor.run(() => openOrganization({ id: organization }));
  const member = members.find((one) => one.email === email);
  if (!member) throw new Error("Missing organization member");
  // Another role in the same organization ends no login, so the pages still show it.
  for (const role of ["owner", "member"] as const) {
    await visitor.run(() => setRole({ organization, id: member.id, role }));
    expect(await login.ask((cloud) => cloud.account.me())).toMatchObject({ email });
    expect(await computersOf(colleague.visitor)).toEqual(only("Workshop", "a laptop"));
  }
  expect((await visitor.run(() => takeOut({ organization, id: member.id }))).ok).toBe(true);
  const me = () => login.ask((cloud) => cloud.account.me());
  await expect(me()).rejects.toThrow(LoginNeeded);
  expect(await computersOf(colleague.visitor)).toEqual(only("a laptop"));
  expect((await visitor.run(() => addMember({ organization, email, role: "member" }))).ok).toBe(
    true,
  );
  await accept(colleague.visitor, organization);
  await expect(me()).rejects.toThrow(LoginNeeded);
  expect(await computersOf(colleague.visitor)).toEqual(only("a laptop"));
  expect(await colleague.ask((cloud) => cloud.account.projects())).toEqual([]);
});

it("keeps an operator's pending restore in place when a project login asks to deploy", async () => {
  const tea = await invite("rose");
  const { params } = tea;
  const login = await connect(tea.visitor, params.project, "production");
  const build = await tea.upload("one");
  const backup = crypto.randomUUID();
  await tea.ask((cloud) =>
    cloud.data.startRestore({ params, payload: { ...tea.saved(build), backup } }),
  );
  await local.advance("0 minutes");
  await expect(
    login.ask((cloud) => cloud.project.deploy({ params, payload: { build } })),
  ).rejects.toThrow(Refused);
  expect((await tea.status()).restoring).toBe(true);
});

it("gives nothing away to somebody who sends their own login link to another person", async () => {
  const victim = await local.visitor({ email: "victim@example.com" });
  const secret = "only the attacker's computer has it";
  const code = await victim.run(() =>
    allowComputer({ request: hashOf(secret), computer: "Your laptop" }),
  );
  const finish = commandOf(await local.visitor());
  const guess = (code: string) =>
    finish((cloud) => cloud.login.finish({ payload: { secret, code } }));

  const wrong = code.replaceAll("-", "") === "BBBBBBBB" ? "CCCC-CCCC" : "BBBB-BBBB";
  await Promise.all(Array.from({ length: 5 }, () => expect(guess(wrong)).rejects.toThrow(Refused)));
  await expect(guess(code)).rejects.toThrow(Refused);
  expect(await victim.run(listComputers)).toEqual([]);
});

it("renews an active login and expires it after a month of inactivity", async () => {
  const lena = await invite("lena");
  const listProjects = () => lena.ask((cloud) => cloud.account.projects());
  expect(await listProjects()).toEqual([{ name: "lena-site" }]);
  expect(JSON.stringify(await lena.visitor.run(listComputers))).not.toContain(lena.token);
  expect((await local.emails()).findLast(({ to }) => to === "lena@example.com")?.subject).toContain(
    "lena's laptop",
  );

  const readLogin = async () => (await lena.visitor.run(listComputers))[0];
  const id = (await readLogin())?.id ?? "";
  // Moving the clock by a month would run each job of every minute.
  const wasUsed = (daysAgo: number) =>
    lena.visitor.run(() => {
      const usedAt = new Date(site.now().getTime() - daysAgo * 24 * 60 * 60_000);
      return site.system.data.logins.update(id, { usedAt });
    });
  await wasUsed(29);
  await listProjects();
  const { usedAt, now } = await lena.visitor.run(async () => ({
    usedAt: (await listComputers())[0]?.usedAt.getTime(),
    now: site.now().getTime(),
  }));
  expect(usedAt).toBeGreaterThan(now - 60_000);
  await wasUsed(31);
  await expect(listProjects()).rejects.toThrow(LoginNeeded);
  expect(await readLogin()).toBeUndefined();
});

it("disconnects a computer immediately when its owner logs out", async () => {
  const maya = await invite("maya");
  await maya.ask((cloud) => cloud.account.logout());
  await expect(maya.ask((cloud) => cloud.account.projects())).rejects.toThrow(LoginNeeded);
  expect(await maya.visitor.run(listComputers)).toEqual([]);
});

it("does not expand an approved login or revive its code when a permission is reissued", async () => {
  const owner = await invite("maple", []);
  const { visitor, params, accountId } = owner;
  const revoke = await grant(owner, accountId, "previews.create");
  const request = await requestLogin(visitor, params.project);
  const code = await request.approve();
  if (!code.ok) throw new Error(code.message);
  const login = await connect(visitor, params.project);
  await grant(owner, accountId, "previews.read");
  expect(await owner.ask((cloud) => cloud.project.previews({ params }))).toEqual([]);
  await expect(login.ask((cloud) => cloud.project.previews({ params }))).rejects.toThrow(NoProject);
  await revoke();
  await grant(owner, accountId, "previews.create");
  await expect(request.finish(code.value, params.project)).rejects.toThrow(Refused);
  await expect(login.ask((cloud) => cloud.account.me())).rejects.toThrow(LoginNeeded);
});
