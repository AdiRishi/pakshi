import { expect, it } from "vitest";

import { site } from "../../src/site";
import { local } from "../local";

it("assigns the seat to the caller staff chose, even when another Jo is on file", async () => {
  await local.addPerson({ name: "Jo", phone: "+44 7700 900111" });
  const caller = await local.addPerson({ name: "Jo", phone: "+44 7700 900222" });
  const desk = await local.visitor();
  const pottery = await desk.run(() =>
    site.system.data.classes.create({ title: "Pottery", places: 1 }),
  );
  await local.press("classes", "book", pottery.id, { callerId: caller.id });
  expect(await desk.run(() => site.system.data.bookings.all())).toMatchObject([
    { classId: pottery.id, accountId: caller.id },
  ]);
});
