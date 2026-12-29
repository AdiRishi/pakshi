import { expect, it } from "vitest";

import { addNote, cancel, reserve } from "../../src/pages";
import { site } from "../../src/site";
import { local } from "../local";

it("keeps a progress note off another student's page", async () => {
  const ada = await local.visitor({ name: "Ada", email: "ada@example.com" });
  const jo = await local.visitor({ name: "Jo", email: "jo@example.com" });
  await ada.run(() => addNote({ text: "Use less water." }));
  const mine = await ada.fetch("/");
  const theirs = await jo.fetch("/");
  expect(mine.status).toBe(200);
  expect(theirs.status).toBe(200);
  expect(await mine.text()).toContain("Use less water.");
  expect(await theirs.text()).not.toContain("Use less water.");
});

it("keeps one register entry per student until its owner cancels", async () => {
  const { id: classId } = await local.publish("classes", {
    title: "Throw a bowl",
    day: "2027-04-21",
    time: "10:00",
    places: 2,
  });
  const ada = await local.visitor({ name: "Ada", email: "ada@example.com" });
  const jo = await local.visitor({ name: "Jo", email: "jo@example.com" });
  await ada.run(() => reserve({ classId }));
  expect(await ada.run(() => reserve({ classId }))).toMatchObject({ code: "duplicate" });
  const [entry] = await ada.run(() => site.system.data.bookings.all({ where: { classId } }));
  expect.assert(entry);
  expect(entry).toMatchObject({ student: "Ada", day: "2027-04-21", accountId: ada.accountId });
  const remove = () => cancel({ id: entry.id });
  expect(await jo.run(remove)).toMatchObject({ code: "not_found" });
  expect(await ada.run(() => site.data.bookings.left({ classId }))).toBe(1);
  expect(await ada.run(remove)).toMatchObject({ ok: true });
  expect(await jo.run(() => site.data.bookings.left({ classId }))).toBe(2);
});

it("keeps a same-day booking on the tutor's register when a student tries to cancel", async () => {
  const { id: classId } = await local.publish("classes", {
    title: "Glazing",
    day: "2027-04-20",
    time: "14:00",
    places: 1,
  });
  const student = await local.visitor({ name: "Lee", email: "lee@example.com" });
  await student.run(() => reserve({ classId }));
  const booking = await student.run(() => site.data.bookings.get({ classId }));
  expect.assert(booking);
  expect(await student.run(() => cancel({ id: booking.id }))).toMatchObject({ code: "condition" });
  expect(await student.run(() => site.system.data.bookings.get({ id: booking.id }))).toMatchObject({
    student: "Lee",
  });
});
