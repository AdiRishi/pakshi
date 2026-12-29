import { LeadNeeded, LoginNeeded, NoProject } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { checkCode, sendCode } from "../../src/blocks/sign-in-actions";
import { addKey } from "../../src/command/keys";
import { openDoor } from "../../src/data/data";
import { addMember, inviteAnybody } from "../../src/pages/people";
import { begin } from "../../src/people/beginning";
import { listRemoved } from "../../src/people/list";
import { addToTeam, setAdministrator } from "../../src/people/members";
import { openAsAdministrator, openProjectFor, openTeamFor } from "../../src/people/people";
import { removePerson } from "../../src/people/removal";
import { putPreview } from "../../src/projects/previews";
import { deleteProject, deploy } from "../../src/projects/wanted";
import { site } from "../../src/site";
import {
  commandOf,
  intercept,
  invite,
  join,
  local,
  login,
  named,
  openInstallation,
  sitesOf,
} from "../cloud";

it("names the first administrator once, and lets another one in later", async () => {
  const { visitor, id, by } = await openInstallation();
  expect(await by()).toMatchObject({ actor: { email: named } });
  const greetings = (await local.emails()).filter(
    ({ to, text }) => to === named && text.includes("As an administrator"),
  );
  expect(greetings).toHaveLength(1);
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
  const ravi = await join(asha, "ravi@example.com", "developer");
  const build = await asha.upload("one");
  await ravi.ask((cloud) => cloud.project.deploy({ params, payload: { build } }));
  await local.advance("0 minutes");
  expect(await asha.page()).toBe("one");
  const { visitor } = await openInstallation();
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
    expect((await linkFor(one)).url).toMatch(/^https:\/\/asha-site--studio\.sites\.example\//u);
  expect(await ravi.ask((cloud) => cloud.account.projects())).toEqual([{ name: "asha-site" }]);
});

it("lets an outside colleague sign in only after an administrator invites them", async () => {
  const cara = await invite("cara");
  const { visitor: ada } = await openInstallation();
  const email = "friend@elsewhere.example";
  const friend = await local.visitor();
  const invitation = { email, team: cara.teamId, role: "developer" } as const;
  expect(await cara.visitor.run(() => addMember(invitation))).toMatchObject({
    ok: false,
    code: "refused",
  });

  const signInCode = async () => {
    expect(await friend.run(() => sendCode({ email }))).toMatchObject({ ok: true });
    const sent = (await local.emails()).findLast(({ to }) => to === email);
    return sent?.text.match(/\d{4} \d{4}/u)?.[0];
  };
  expect(await signInCode()).toBeUndefined();
  expect(await ada.run(() => inviteAnybody(invitation))).toMatchObject({ ok: true });
  const code = await signInCode();
  expect.assert(code);
  await friend.run(() => checkCode({ code, returnTo: "/sites" }));
  expect(await sitesOf(friend)).toEqual(["cara-site"]);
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
  await other.setStaff("eve@example.com", "owner@example.com");

  const { visitor, by, findRemoved } = await openInstallation();
  const actor = await by();
  await visitor.run(() => removePerson(actor, eve.id));
  await expect(eve.ask((cloud) => cloud.project.status({ params }))).rejects.toThrow(LoginNeeded);
  await expect(ci((cloud) => cloud.project.status({ params }))).rejects.toThrow("doesn't work");
  expect(await eve.visitor.run(() => site.accounts.current())).toBeNull();
  await local.advance("0 minutes");
  expect(await readBackup()).toBe(404);
  expect(await findRemoved("eve@example.com")).toMatchObject({ by: named, open: null });
  const { ownerless } = await visitor.run(listRemoved);
  expect(ownerless).not.toContain("other-site");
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
  await expect(gwen.visitor.run(() => putPreview(asked, { build }))).rejects.toThrow(NoProject);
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
  await hugo.setStaff("iris@example.com");
  const { visitor, by } = await openInstallation();
  const actor = await by();
  const recover = intercept(({ url }) =>
    url.includes("henk-site--studio.sites.example")
      ? new Response("It is broken.", { status: 500 })
      : undefined,
  );
  await visitor.run(() => removePerson(actor, iris.id));
  const open = async () =>
    (await visitor.run(listRemoved)).people.find(({ email }) => email === "iris@example.com")?.open;
  await local.advance("0 minutes");
  expect(await open()).toMatchObject({
    account: false,
    studios: [{ name: "henk-site", isAskedLater: false }],
  });
  recover();
  await local.advance("2 minutes");
  expect(await open()).toBeNull();
  // She was its only owner, so somebody has to make another one.
  expect((await visitor.run(listRemoved)).ownerless).toContain("henk-site");
});
