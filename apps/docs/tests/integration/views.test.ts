import { expect, it } from "vitest";

import { site } from "../../src/site";
import { local } from "../local";

it("counts a late repair until it is ready and excludes work due today", async () => {
  const desk = await local.visitor();
  const { repairs } = site.system.data;
  const lamp = await desk.run(() => repairs.create({ item: "Lamp", due: "2027-04-19" }));
  await desk.run(() => repairs.create({ item: "Radio", due: "2027-04-20" }));
  expect(lamp.status).toBe("Waiting");
  expect(await local.tile("overdue")).toBe(1);
  await desk.run(() => repairs.update(lamp.id, { status: "In progress" }));
  expect(await local.tile("overdue")).toBe(1);
  await desk.run(() => repairs.update(lamp.id, { status: "Ready" }));
  expect(await local.tile("overdue")).toBe(0);
});
