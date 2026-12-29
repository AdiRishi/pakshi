import { expect, it } from "vitest";

import { chooseAdministrator, openPeople, removeFromAll } from "../../src/pages/people";
import { local, named, openInstallation } from "../cloud";

it("keeps one administrator in charge when the last two remove each other", async () => {
  const { visitor: ada, id } = await openInstallation();
  expect(await ada.run(() => removeFromAll({ id }))).toMatchObject({ ok: false, code: "refused" });

  const email = "kai@pakshi-organization.example";
  const kai = await local.visitor({ email });
  const kaiId = kai.accountId;
  expect.assert(kaiId);
  expect(await ada.run(() => chooseAdministrator({ id: kaiId, isOne: true }))).toMatchObject({
    ok: true,
  });

  const [removedKai, removedAda] = await Promise.all([
    ada.run(() => removeFromAll({ id: kaiId })),
    kai.run(() => removeFromAll({ id })),
  ]);
  expect(removedKai.ok).not.toBe(removedAda.ok);
  const remaining = removedKai.ok ? ada : kai;
  const { people } = await remaining.run(() => openPeople());
  expect(people).toMatchObject([{ email: removedKai.ok ? named : email, isAdministrator: true }]);
});
