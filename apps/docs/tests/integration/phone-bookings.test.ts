import { expect, it } from "vitest";

import { site } from "../../src/site";
import { local } from "../local";

it("keeps the last seat for a different caller after a repeat call", async () => {
  const jo = await local.addPerson({ name: "Jo", phone: "+447700900111" });
  const ada = await local.addPerson({ name: "Ada", phone: "+447700900222" });
  const lee = await local.addPerson({ name: "Lee", phone: "+447700900333" });
  const desk = await local.visitor();
  const pottery = await desk.run(() =>
    site.system.data.classes.create({ title: "Pottery", places: 2 }),
  );
  const book = (callerId: string) => local.press("classes", "book", pottery.id, { callerId });
  await book(jo.id);
  await expect(book(jo.id)).rejects.toMatchObject({ code: "condition" });
  await book(ada.id);
  await expect(book(lee.id)).rejects.toMatchObject({ code: "condition" });
  const register = await desk.run(() =>
    site.system.data.bookings.all({ include: { account: true } }),
  );
  expect(register.map(({ account }) => account?.phone).sort()).toEqual([
    "+447700900111",
    "+447700900222",
  ]);
});
