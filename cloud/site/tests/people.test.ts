import { LeadNeeded, LoginNeeded, NoProject } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { addKey } from "../src/command/keys";
import { openDoor } from "../src/data/data";
import { openProjects } from "../src/pages";
import { begin } from "../src/people/beginning";
import { listRemoved } from "../src/people/list";
import { addToTeam, invitePerson, removePerson, setAdministrator } from "../src/people/members";
import { openAsAdministrator, openProjectFor, openTeamFor } from "../src/people/people";
import { putPreview } from "../src/projects/previews";
import { deleteProject, deploy } from "../src/projects/wanted";
import { site } from "../src/site";
import { commandOf, invite, type Invited, local, login, outside } from "./cloud";

const named = "ada@acme.example";

/** The first administrator, whom the installation names. */
async function openInstallation() {
  const ada = await local.visitor();
  await ada.run(begin);
  const visitor = await local.visitor({ email: named });
  const id = visitor.accountId ?? "";
  return { visitor, id, by: () => visitor.run(async () => openAsAdministrator({ id })) };
}

/** Puts somebody new into the team of somebody else, and connects their computer. */
async function join(
  { visitor, accountId, teamId }: Invited,
  email: string,
  role: "developer" | "lead",
) {
  const newcomer = await local.visitor({ email });
  await visitor.run(async () => {
    const team = await openTeamFor(accountId, teamId, "lead");
    await addToTeam(team, team, email, role);
  });
  return {
    visitor: newcomer,
    id: newcomer.accountId ?? "",
    ...(await login(newcomer, "a laptop")),
  };
}

it("names the first administrator once, and lets another one in later", async () => {
  const { visitor, id, by } = await openInstallation();
  expect(await by()).toMatchObject({ actor: { email: named } });
  const email = (await local.emails()).findLast(({ to }) => to === named);
  expect(email?.text).toContain("As an administrator");
  const bea = await local.visitor({ email: "bea@acme.example" });
  const first = await by();
  await visitor.run(() => setAdministrator(first, bea.accountId ?? "", true));
  const second = await bea.run(() => openAsAdministrator({ id: bea.accountId ?? "" }));
  await bea.run(() => setAdministrator(second, id, false));
  // The installation still names Ada, and that was used up.
  await visitor.run(begin);
  await expect(by()).rejects.toThrow("Only an administrator");
  await bea.run(() => setAdministrator(second, id, true));
});

it("lets a developer deploy, a lead do everything in the team, and nobody else anything", async () => {
  const [asha, jon] = [await invite("asha"), await invite("jon")];
  const { params } = asha;
  await asha.deploy("one");
  const ravi = await join(asha, "ravi@example.com", "developer");
  const { visitor, id } = await openInstallation();
  const administrator = await login(visitor, "a desktop");
  type Someone = Pick<typeof ravi, "ask">;
  const statusFor = ({ ask }: Someone) => ask((cloud) => cloud.project.status({ params }));
  const linkFor = ({ ask }: Someone) =>
    ask((cloud) => cloud.project.ownerLink({ params, payload: { email: "me@example.com" } }));

  expect((await statusFor(ravi)).live?.release).toBe(1);
  await expect(linkFor(ravi)).rejects.toThrow(LeadNeeded);
  await expect(ravi.ask((cloud) => cloud.deletion.start({ params }))).rejects.toThrow(LeadNeeded);
  await expect(statusFor(jon)).rejects.toThrow(NoProject);
  for (const one of [asha, administrator])
    expect((await linkFor(one)).url).toMatch(/^https:\/\/asha-site\.studio\.example\//u);
  expect(id).not.toBe("");
  expect(await ravi.ask((cloud) => cloud.account.projects())).toEqual([{ name: "asha-site" }]);
});

it("lets only an administrator invite somebody from outside", async () => {
  const cara = await invite("cara");
  const { visitor, by } = await openInstallation();
  const add = (email: string) =>
    cara.visitor.run(async () => {
      const team = await openTeamFor(cara.accountId, cara.teamId, "lead");
      await addToTeam(team, team, email, "developer");
    });
  await expect(add("friend@elsewhere.example")).rejects.toThrow("Only an administrator can invite");
  const actor = await by();
  await visitor.run(() =>
    invitePerson(actor, {
      email: "friend@elsewhere.example",
      isAdministrator: false,
      team: { id: cara.teamId, role: "developer" },
    }),
  );
  const friend = await local.visitor({ email: "friend@elsewhere.example" });
  expect(await friend.run(() => openProjects())).toMatchObject({
    teams: [{ id: cara.teamId, isLead: false, projects: [{ name: "cara-site" }] }],
  });
});

it("ends everything that somebody can do, in every project, and keeps them out", async () => {
  const [dora, other] = [await invite("dora"), await invite("other")];
  const { params, teamId } = dora;
  await dora.deploy("one");
  await other.deploy("one");
  const eve = await join(dora, "eve@example.com", "lead");
  const project = await eve.visitor.run(() =>
    openProjectFor({ id: eve.id }, params.project, "lead"),
  );
  const ci = commandOf(await local.visitor(), await eve.visitor.run(() => addKey(project, "CI")));
  const { url, headers } = await eve.ask((cloud) => cloud.data.openBackupDoor({ params }));
  const readBackup = async () => (await fetch(`${url}/deploy/backup`, { headers })).status;
  expect(await readBackup()).toBe(200);
  // Of the Studio of the other project, only that one knows.
  await outside({ staff: ["eve@example.com", "owner@example.com"] });

  const { visitor, by } = await openInstallation();
  const actor = await by();
  await visitor.run(() => removePerson(actor, eve.id));
  await expect(eve.ask((cloud) => cloud.project.status({ params }))).rejects.toThrow(LoginNeeded);
  await expect(ci((cloud) => cloud.project.status({ params }))).rejects.toThrow("doesn't work");
  expect(await eve.visitor.run(() => site.accounts.current())).toBeNull();
  await local.advance("0 minutes");
  expect(await readBackup()).toBe(404);
  const { people, ownerless } = await visitor.run(listRemoved);
  expect(people).toMatchObject([{ email: "eve@example.com", by: named, open: [] }]);
  expect(ownerless).toEqual([]);
  expect(await dora.status()).toMatchObject({ live: { release: 1 } });

  // A lead can't bring back whom an administrator removed.
  const again = dora.visitor.run(async () => {
    const team = await openTeamFor(dora.accountId, teamId, "lead");
    await addToTeam(team, team, "eve@example.com", "developer");
  });
  await expect(again).rejects.toThrow("An administrator removed eve@example.com");
});

it("takes no deployment from somebody who is removed while their command sends it", async () => {
  const finn = await invite("finn");
  const { params } = finn;
  await finn.deploy("one");
  const gwen = await join(finn, "gwen@example.com", "developer");
  const { visitor, by } = await openInstallation();
  const actor = await by();
  const build = await finn.upload("two");
  // The website has looked at what she may do, and she is removed before it writes anything.
  const asked = await gwen.visitor.run(() =>
    openProjectFor({ id: gwen.id }, params.project, "developer"),
  );
  await visitor.run(() => removePerson(actor, gwen.id));
  await expect(gwen.visitor.run(() => deploy(asked, { build }))).rejects.toThrow(NoProject);
  await expect(gwen.visitor.run(() => deleteProject(asked))).rejects.toThrow(NoProject);
  await expect(gwen.visitor.run(() => putPreview(asked, build))).rejects.toThrow("ended it");
  await expect(gwen.visitor.run(() => openDoor(asked, "import"))).rejects.toThrow(NoProject);
  await local.advance("0 minutes");
  expect(await finn.page()).toBe("one");
  expect(await finn.status()).toMatchObject({ working: null, live: { release: 1 } });
});

it("stops a deployment that somebody began right before they were removed", async () => {
  const lou = await invite("loulou");
  const { params } = lou;
  await lou.deploy("one");
  const max = await join(lou, "max@example.com", "developer");
  const { visitor, by } = await openInstallation();
  const actor = await by();
  const build = await lou.upload("two");
  await max.ask((cloud) => cloud.project.deploy({ params, payload: { build } }));
  await visitor.run(() => removePerson(actor, max.id));
  await local.advance("1 minute");
  expect(await lou.page()).toBe("one");
  expect(await lou.status()).toMatchObject({ working: null, live: { release: 1 }, refused: null });
});

it("tries a project again that didn't answer, and says so until then", async () => {
  const hugo = await invite("henk");
  await hugo.deploy("one");
  const iris = await join(hugo, "iris@example.com", "developer");
  await outside({ staff: ["iris@example.com"] });
  const { visitor, by } = await openInstallation();
  const actor = await by();
  const works = globalThis.fetch;
  globalThis.fetch = async (input, init) =>
    new Request(input).url.includes("henk-site.studio")
      ? new Response("It is broken.", { status: 500 })
      : works(input, init);
  await visitor.run(() => removePerson(actor, iris.id));
  const open = async () =>
    (await visitor.run(listRemoved)).people.find(({ email }) => email === "iris@example.com")?.open;
  await local.advance("0 minutes");
  expect(await open()).toEqual(["henk-site"]);
  globalThis.fetch = works;
  await local.advance("2 minutes");
  expect(await open()).toEqual([]);
  // She was its only owner, so somebody has to make another one.
  expect((await visitor.run(listRemoved)).ownerless).toContain("henk-site");
});

it("always keeps an administrator, also when two remove each other at the same moment", async () => {
  const { visitor, id, by } = await openInstallation();
  const kai = await local.visitor({ email: "kai@acme.example" });
  const kaiId = kai.accountId ?? "";
  const ada = await by();
  await expect(visitor.run(() => removePerson(ada, id))).rejects.toThrow("can't remove yourself");
  await visitor.run(() => setAdministrator(ada, kaiId, true));
  const second = await kai.run(() => openAsAdministrator({ id: kaiId }));
  const both = await Promise.allSettled([
    visitor.run(() => removePerson(ada, kaiId)),
    kai.run(() => removePerson(second, id)),
  ]);
  expect(both.map(({ status }) => status).toSorted()).toEqual(["fulfilled", "rejected"]);
  expect(await visitor.run(() => site.system.data.administrators.count())).toBeGreaterThan(0);
});
