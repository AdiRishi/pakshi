import { expect, it } from "vitest";

import { openDoor } from "../../src/pages/frame";
import { endTeam, newTeam, openOne, openTeams } from "../../src/pages/people";
import { findAnything } from "../../src/pages/sites";
import { begin } from "../../src/people/beginning";
import { local, named, openInstallation } from "../cloud";
import { draw } from "../draw";

const visitor = await local.visitor();
await Promise.all([visitor.run(() => openDoor()), visitor.run(begin)]);
const { visitor: ada, id } = await openInstallation();

it("appoints the administrator once without a team when the first request and scheduled job coincide", async () => {
  expect(await ada.run(() => openOne({ id }))).toMatchObject({
    email: named,
    isAdministrator: true,
    teams: [],
  });
  expect((await local.emails()).filter(({ to }) => to === named)).toHaveLength(1);
  expect(await ada.run(() => openTeams())).toEqual([]);
  expect((await draw(ada, "/sites")).html).toContain('href="/teams"');
  expect((await draw(ada, "/teams")).text).toContain("New team");
  expect((await draw(ada, "/installation")).html).toContain('href="/teams"');
});

it("lets only administrators find people before the first team exists", async () => {
  const email = "guest@pakshi-installation.example";
  const guest = await local.visitor({ email });
  expect(await guest.run(() => openDoor())).toMatchObject({ signedIn: true });
  expect(await guest.run(() => openTeams())).toEqual([]);
  const search = () => findAnything({ search: email });
  expect(await ada.run(search)).toMatchObject({ people: [{ email }] });
  expect(await guest.run(search)).toEqual({ sites: [], people: [] });
});

it("lets an administrator delete the last empty team", async () => {
  await ada.run(() => newTeam({ name: "Design" }));
  const [team] = await ada.run(() => openTeams());
  expect.assert(team);
  expect(await ada.run(() => endTeam({ id: team.id }))).toMatchObject({ ok: true });
  expect(await ada.run(() => openTeams())).toEqual([]);
});
