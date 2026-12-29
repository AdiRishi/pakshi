import { expect, it } from "vitest";

import { markPresent, myPupils } from "../../src/coaching";
import { site } from "../../src/site";
import { local } from "../local";

it("moves both visibility and attendance rights when a pupil changes coaches", async () => {
  const jo = await local.visitor({ email: "jo@school.example" });
  const kim = await local.visitor({ email: "kim@school.example" });
  const office = await local.visitor();
  const joId = jo.accountId;
  const kimId = kim.accountId;
  expect.assert(joId && kimId);
  const { pupils } = site.system.data;
  const { id, version } = await office.run(() => pupils.create({ name: "Aya", coachId: joId }));

  expect(await jo.run(() => myPupils())).toMatchObject([{ name: "Aya", present: false }]);
  expect(await kim.run(() => myPupils())).toEqual([]);
  expect(await kim.run(() => markPresent({ id, version }))).toMatchObject({ code: "condition" });

  await office.run(() => pupils.update(id, { coachId: kimId }));
  expect(await jo.run(() => markPresent({ id, version }))).toMatchObject({ code: "condition" });
  expect(await jo.run(() => myPupils())).toEqual([]);
  const previous = await jo.fetch("/register");
  expect(previous.status).toBe(200);
  expect(await previous.text()).not.toContain("Aya");
  const [aya] = await kim.run(() => myPupils());
  expect.assert(aya);
  expect(aya.present).toBe(false);
  const current = await kim.fetch("/register");
  expect(current.status).toBe(200);
  expect(await current.text()).toContain("Aya");
  await kim.run(() => markPresent({ id: aya.id, version: aya.version }));
  expect(await kim.run(() => myPupils())).toMatchObject([{ name: "Aya", present: true }]);
});
