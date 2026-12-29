import { expect, it } from "vitest";

import { site } from "../../src/site";
import { local } from "../local";

it("marks only today's booking and leaves tomorrow's booking for the next register", async () => {
  const desk = await local.visitor();
  const book = (student: string, day: string) =>
    desk.run(() => site.system.data.bookings.create({ student, day }));
  const aya = await book("Aya", "2027-04-20");
  const lee = await book("Lee", "2027-04-20");
  const jo = await book("Jo", "2027-04-21");

  expect(await local.tile("unmarked")).toBe(2);
  await local.press("bookings", "attend", aya.id);
  await expect(local.press("bookings", "attend", jo.id)).rejects.toMatchObject({
    code: "condition",
  });
  expect(await local.report("register")).toEqual([
    { booking: aya.id, student: "Aya", present: true },
    { booking: lee.id, student: "Lee", present: false },
  ]);
  expect(await local.tile("unmarked")).toBe(1);

  await local.advance("1 day");
  expect(await local.report("register")).toEqual([
    { booking: jo.id, student: "Jo", present: false },
  ]);
});

it("keeps a journal note private even when another student knows its ID", async () => {
  const aya = await local.visitor({ email: "aya@clay.example" });
  const lee = await local.visitor({ email: "lee@clay.example" });
  const { id } = await aya.run(() => site.data.notes.create({ text: "Try a thinner glaze" }));
  const read = () => site.data.notes.get({ id });
  expect(await aya.run(read)).toMatchObject({ text: "Try a thinner glaze" });
  expect(await lee.run(read)).toBeNull();
});
