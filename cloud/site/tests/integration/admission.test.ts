import { NoProject } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { checkCode } from "../../src/blocks/sign-in-actions";
import { openDoor } from "../../src/pages/frame";
import { addMember, newTeam, openTeams } from "../../src/pages/people";
import { createSite, findAnything } from "../../src/pages/sites";
import { local, login, named, openInstallation, signInCode, sitesOf } from "../cloud";
import { draw } from "../draw";

it("keeps the only team's site private until a colleague is added to the team", async () => {
  const { visitor: ada } = await openInstallation();
  await ada.run(() => newTeam({ name: "Design" }));
  const teams = await ada.run(() => openTeams());
  expect(teams).toMatchObject([{ name: "Design", people: 0 }]);
  const [team] = teams;
  expect.assert(team);
  const project = "gallery";
  expect(
    await ada.run(() => createSite({ team: team.id, name: project, visitors: "asia" })),
  ).toMatchObject({ ok: true });

  const email = "reader@pakshi-installation.example";
  const visitor = await local.visitor();
  const code = await signInCode(visitor, email);
  expect.assert(code);
  await visitor.run(() => checkCode({ code, returnTo: "/sites" }));
  for (let visit = 0; visit < 2; visit++) {
    expect(await visitor.run(() => openDoor())).toMatchObject({ signedIn: true });
    expect(await visitor.run(() => openTeams())).toEqual([]);
    expect(await sitesOf(visitor)).toEqual([]);
  }
  expect(await visitor.run(() => findAnything({ search: project }))).toEqual({
    sites: [],
    people: [],
  });
  const page = await draw(visitor, "/sites");
  expect(page.text).toContain("Ask a lead or an administrator");
  expect(page.text).not.toContain(named);
  expect((await draw(visitor, "/sites/gallery")).text).toContain("This page isn&#x27;t here");
  const { ask } = await login(visitor, "a laptop");
  const status = () => ask((cloud) => cloud.project.status({ params: { project } }));
  expect(await ask((cloud) => cloud.account.projects())).toEqual([]);
  await expect(status()).rejects.toThrow(NoProject);

  expect(await ada.run(() => addMember({ team: team.id, email, role: "developer" }))).toMatchObject(
    { ok: true },
  );
  expect(await sitesOf(visitor)).toEqual(["gallery"]);
  expect(await status()).toMatchObject({ name: "gallery" });
});
