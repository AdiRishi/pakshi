import { expect, it } from "vitest";

import { openInstallation as overview, tellAll } from "../../src/pages/installation";
import { site } from "../../src/site";
import { invite, local, openInstallation } from "../cloud";

it("notifies each owner once when an administrator repeats the restore notice", async () => {
  const { visitor: ada } = await openInstallation();
  await invite("wanda");
  await local.advance("2 minutes");
  const from = await ada.run(async () => site.now());
  await local.advance("2 minutes");
  await ada.run(() => site.system.data.lastTime.update("only", { time: from }));
  await local.advance("2 minutes");
  const [restore] = (await ada.run(() => overview())).restores;
  expect.assert(restore);
  expect(restore).toMatchObject({ from, toldAt: null });
  const notify = () => ada.run(() => tellAll({ id: restore.id }));
  expect(await notify()).toMatchObject({ ok: true });
  expect(await notify()).toMatchObject({ ok: true });
  const notices = (await local.emails()).filter(({ text }) =>
    text.includes("deploy keys that somebody ended"),
  );
  expect(notices.map(({ to }) => to).toSorted()).toEqual(["ada@acme.example", "wanda@example.com"]);
  expect((await ada.run(() => overview())).restores[0]?.toldAt).toBeInstanceOf(Date);
});
