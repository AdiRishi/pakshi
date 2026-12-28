import { expect, it } from "vitest";

import { endTeam, inviteAnybody, newTeam, openTeams } from "../../src/pages/people";
import { local, openInstallation } from "../cloud";

it("keeps one team when two administrators delete different teams at the same time", async () => {
  const { visitor: ada } = await openInstallation();
  const email = "bea@pakshi-organization.example";
  await ada.run(() => inviteAnybody({ email, role: "administrator", team: null }));
  const bea = await local.visitor({ email });
  await ada.run(() => newTeam({ name: "Design" }));
  const [first, second] = await bea.run(() => openTeams());
  expect.assert(first && second);

  const [adas, beas] = await Promise.all([
    ada.run(() => endTeam({ id: first.id })),
    bea.run(() => endTeam({ id: second.id })),
  ]);
  expect(await ada.run(() => openTeams())).toEqual([adas.ok ? second : first]);
  expect(adas.ok).not.toBe(beas.ok);
});
