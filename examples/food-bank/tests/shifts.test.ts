import { expect, it } from "vitest";

import { giveUpShift, openToday, reserveShift } from "../src/functions/work";
import { site } from "../src/site";
import { startFoodBank } from "./food-bank";

const { local, run, ravi, asha } = await startFoodBank();
const jo = await local.visitor({ email: "jo@example.com", name: "Jo", warehouse: true });

async function addShift(name: string, places: number) {
  const { id } = await run(() => site.system.data.shifts.create({ name, time: "09:00", places }));
  return { shiftId: id, starts: new Date("2027-01-04T09:00Z") };
}

it("gives the last place to just one volunteer and keeps their name off the other’s page", async () => {
  const shift = await addShift("Packing", 1);
  const volunteers = [ravi, jo];
  const answers = await Promise.all(
    volunteers.map((person) => person.run(() => reserveShift(shift))),
  );
  expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
  expect(answers).toContainEqual(expect.objectContaining({ code: "full" }));

  const reserved = { id: expect.any(String), present: false };
  for (const [index, person] of volunteers.entries()) {
    const { shifts } = await person.run(() => openToday());
    expect(shifts.find(({ id }) => id === shift.shiftId)).toEqual({
      id: shift.shiftId,
      name: "Packing",
      time: "09:00",
      starts: shift.starts,
      left: 0,
      booking: answers[index]?.ok ? reserved : null,
    });
  }
});

it("lets another volunteer take the last place only when its owner gives it up", async () => {
  const shift = await addShift("Deliveries", 1);
  await ravi.run(() => reserveShift(shift));
  const { shifts } = await ravi.run(() => openToday());
  const booking = shifts.find(({ id }) => id === shift.shiftId)?.booking;
  expect.assert(booking);
  const place = { id: booking.id };

  expect(await jo.run(() => giveUpShift(place))).toMatchObject({ code: "not_found" });
  expect(await jo.run(() => reserveShift(shift))).toMatchObject({ code: "full" });
  expect(await ravi.run(() => giveUpShift(place))).toMatchObject({ ok: true });
  expect(await jo.run(() => reserveShift(shift))).toMatchObject({ ok: true });
});

it("lets staff release a place for a volunteer who can’t come", async () => {
  const shift = await addShift("Collections", 1);
  await ravi.run(() => reserveShift(shift));
  const booking = await ravi.run(() => site.data.bookings.get(shift));
  expect.assert(booking);
  await local.press("bookings", "release", booking.id);
  expect(await jo.run(() => reserveShift(shift))).toMatchObject({ ok: true });
});

it("keeps a volunteer’s place after staff mark them present", async () => {
  const shift = await addShift("Stock check", 2);
  expect(await ravi.run(() => reserveShift(shift))).toMatchObject({ ok: true });
  expect(await ravi.run(() => reserveShift(shift))).toMatchObject({ code: "duplicate" });

  const booking = await ravi.run(() => site.data.bookings.get(shift));
  expect.assert(booking);
  expect(booking).toMatchObject({ who: "Ravi", present: false });
  await local.press("bookings", "attendance", booking.id, { present: true });
  expect(await ravi.run(() => giveUpShift({ id: booking.id }))).toMatchObject({
    code: "condition",
  });
  await expect(local.press("bookings", "release", booking.id)).rejects.toMatchObject({
    code: "condition",
  });
  const { shifts } = await ravi.run(() => openToday());
  expect(shifts).toContainEqual(
    expect.objectContaining({
      id: shift.shiftId,
      left: 1,
      booking: { id: booking.id, present: true },
    }),
  );
});

it("refuses a partner and a volunteer whose warehouse access was withdrawn", async () => {
  const shift = await addShift("Sorting", 1);
  const kim = await local.visitor({ email: "kim@example.com", warehouse: true });
  const { accountId } = kim;
  expect.assert(accountId);
  const previous = await addShift("Restocking", 1);
  await kim.run(() => reserveShift(previous));
  const booking = await kim.run(() => site.data.bookings.get(previous));
  expect.assert(booking);
  await run(() => site.system.accounts.update(accountId, { warehouse: false }));
  expect(await kim.run(() => giveUpShift({ id: booking.id }))).toMatchObject({
    code: "not_a_volunteer",
  });
  for (const person of [asha, kim]) {
    expect(await person.run(() => reserveShift(shift))).toMatchObject({ code: "not_a_volunteer" });
  }
  expect(await ravi.run(() => reserveShift(shift))).toMatchObject({ ok: true });
});

it("keeps yesterday’s register closed and leaves today’s place free", async () => {
  const shift = await addShift("Loading", 1);
  const yesterday = { ...shift, starts: new Date("2027-01-03T09:00Z") };
  const booking = await jo.run(() => site.data.bookings.create({ ...yesterday, who: "Jo" }));

  expect(await ravi.run(() => reserveShift(yesterday))).toMatchObject({ code: "changed" });
  expect(await jo.run(() => giveUpShift({ id: booking.id }))).toMatchObject({ code: "condition" });
  await expect(local.press("bookings", "release", booking.id)).rejects.toMatchObject({
    code: "condition",
  });
  await expect(
    local.press("bookings", "attendance", booking.id, { present: true }),
  ).rejects.toMatchObject({
    code: "condition",
  });
  expect(await ravi.run(() => reserveShift(shift))).toMatchObject({ ok: true });
});

it("retires a daily shift without losing earlier attendance", async () => {
  const shift = await addShift("Donations", 1);
  const past = { ...shift, starts: new Date("2027-01-03T09:00Z") };
  await jo.run(() => site.data.bookings.create({ ...past, who: "Jo", present: true }));
  await run(() => site.system.data.shifts.update(shift.shiftId, { retired: true }));

  const { shifts } = await ravi.run(() => openToday());
  expect(shifts).not.toContainEqual(expect.objectContaining({ id: shift.shiftId }));
  expect(await ravi.run(() => reserveShift(shift))).toMatchObject({ code: "changed" });
  expect(await jo.run(() => site.data.bookings.get(past))).toMatchObject({ present: true });
});
