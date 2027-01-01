import { expect, it } from "vitest";

import { book, cancelVisit, join } from "../src/actions";
import { openRoom } from "../src/pages";
import { site } from "../src/site";
import { inChennai, openSchool, placeAfter } from "./school";

const { local, student, publishClass } = await openSchool();
const day = "2026-12-02";
await local.advance(inChennai(day, "00:00"));
const register = async (classId: string) =>
  (await local.report("today")).filter((row) => row.class === classId);

const timeZone = "America/Toronto";

it("shows the original payment and the member's place on the day in Chennai", async () => {
  const evening = await publishClass("Evening voices", day);
  const parent = await student("Kavita", "GB");
  const member = await student("Meera");
  const sale = await parent.run(() => book({ ...evening, who: "Ana", timeZone }));
  await local.pay(placeAfter(sale));
  await local.pay(placeAfter(await member.run(() => join({ every: "month" }))));
  await member.run(() => book({ ...evening, who: "Meera", timeZone }));

  expect(await register(evening.classId)).toMatchObject([
    {
      title: "Evening voices",
      student: "Ana",
      bookedBy: "Kavita",
      timeZone,
      payment: "Paid",
      paidMinorUnits: 1000,
      currency: "GBP",
      present: false,
    },
    { title: "Evening voices", student: "Meera", payment: "Member", present: false },
  ]);
});

it("shows a tutor's mark and correction only to the family that booked the place", async () => {
  const morning = await publishClass("Morning voices", day);
  const family = await student("Ravi");
  const other = await student("Isha");
  for (const who of ["Indu", "Tara"])
    await local.pay(placeAfter(await family.run(() => book({ ...morning, who, timeZone }))));
  await local.pay(placeAfter(await other.run(() => book({ ...morning, who: "Indu", timeZone }))));
  const room = () => openRoom({});
  const { visits } = await family.run(room);
  const visit = visits.find(({ who }) => who === "Indu");
  expect.assert(visit);
  const mark = (present: boolean) => local.press("bookings", "attendance", visit.id, { present });
  await mark(true);
  expect(await family.run(room)).toMatchObject({
    attendance: [{ who: "Indu", title: "Morning voices" }],
  });
  expect((await other.run(room)).attendance).toEqual([]);
  const marked = (await register(morning.classId)).filter((row) => row.present);
  expect(marked).toMatchObject([{ student: "Indu", bookedBy: "Ravi" }]);
  await mark(false);
  expect((await family.run(room)).attendance).toEqual([]);
});

it("refuses a cancelled booking even after the same singer books again", async () => {
  const meeting = await publishClass("Small voices", day);
  const singer = await student("bala");
  const reserve = async () => {
    const sale = await singer.run(() => book({ ...meeting, who: "Bala", timeZone }));
    await local.pay(placeAfter(sale));
  };
  await reserve();
  const [old] = (await singer.run(() => openRoom({}))).visits;
  expect.assert(old);
  await singer.run(() => cancelVisit({ kind: "class", id: old.id }));
  await reserve();
  await expect(
    local.press("bookings", "attendance", old.id, { present: true }),
  ).rejects.toMatchObject({ code: "not_found" });
  expect(await register(meeting.classId)).toMatchObject([{ student: "Bala", present: false }]);
});

it("shows no payment for a phone booking and refuses attendance after a call-off", async () => {
  const meeting = await publishClass("Voices", day);
  const singer = await student("Dev");
  const place = await singer.run(() =>
    site.data.bookings.create({
      ...meeting,
      who: "Dev",
      timeZone,
    }),
  );
  expect(await register(meeting.classId)).toMatchObject([
    { student: "Dev", payment: null, paidMinorUnits: null, currency: null },
  ]);
  const visits = async () => (await singer.run(() => openRoom({}))).visits;
  expect(await visits()).toMatchObject([{ id: place.id }]);
  await local.publish("classes", { weekday: "Thursday" }, { id: meeting.classId });
  await local.press("classes", "call-off", meeting.classId, {
    day,
    why: "Asha has lost her voice.",
  });
  expect(await visits()).toEqual([]);
  const notice = (await local.emails()).find(({ text }) =>
    text.includes("Asha has lost her voice."),
  );
  expect(notice?.subject).toContain("2026");
  expect(notice?.text).toContain("No payment is linked");
  await singer.run(() => cancelVisit({ kind: "class", id: place.id }));
  expect(await register(meeting.classId)).toMatchObject([{ calledOff: true, student: "Dev" }]);
  await expect(
    local.press("bookings", "attendance", place.id, { present: true }),
  ).rejects.toMatchObject({ code: "condition" });
});

it("leaves today's class empty when a singer booked next week's meeting", async () => {
  const { classId } = await publishClass("Wednesday voices", day);
  const singer = await student("sita");
  const next = { classId, starts: inChennai("2026-12-09", "18:30"), who: "Sita", timeZone };
  await local.pay(placeAfter(await singer.run(() => book(next))));
  const [place] = (await singer.run(() => openRoom({}))).visits;
  expect.assert(place);
  expect(await register(classId)).toMatchObject([
    { starts: inChennai(day, "18:30"), student: null },
  ]);
  await expect(
    local.press("bookings", "attendance", place.id, { present: true }),
  ).rejects.toMatchObject({ code: "condition" });
});

it("keeps a paid singer on the original register when the school moves the class", async () => {
  const { classId } = await publishClass("Choir", "2026-11-25");
  const starts = inChennai(day, "18:30");
  const singer = await student("lina");
  const sale = await singer.run(() => book({ classId, starts, who: "Lina", timeZone }));
  await local.pay(placeAfter(sale));

  await local.publish("classes", { lastDay: "2026-11-25" }, { id: classId });
  await publishClass("Choir", "2026-12-03");

  const [row] = await register(classId);
  expect(row).toMatchObject({ student: "Lina", starts, payment: "Paid" });
  expect.assert(typeof row?.booking === "string");
  await local.press("bookings", "attendance", row.booking, { present: true });
  const room = await singer.run(() => openRoom({}));
  expect(room.attendance).toMatchObject([{ who: "Lina", starts }]);
});

it("calls off both times after an edit, only for the selected class and day", async () => {
  const original = await publishClass("Duets", day);
  const other = await publishClass("Harmony", day);
  const singer = await student("rani");
  const reserve = async (meeting: typeof original) => {
    const sale = await singer.run(() => book({ ...meeting, who: "Rani", timeZone }));
    await local.pay(placeAfter(sale));
  };
  await reserve(original);
  await reserve(other);
  await reserve({ ...original, starts: inChennai("2026-12-09", "18:30") });
  await local.publish("classes", { time: "19:30" }, { id: original.classId });
  await reserve({ ...original, starts: inChennai(day, "19:30") });

  await local.press("classes", "call-off", original.classId, { day, why: "No duets today." });

  const room = await singer.run(() => openRoom({}));
  expect(room.visits).toMatchObject([
    { title: "Harmony", starts: inChennai(day, "18:30") },
    { title: "Duets", starts: inChennai("2026-12-09", "18:30") },
  ]);
  const payments = await singer.run(() => Array.fromAsync(site.payments.all()));
  expect(payments.flatMap(({ refunded }) => (refunded ? [refunded.text] : []))).toEqual([
    "₹800",
    "₹800",
  ]);
  const notices = (await local.emails()).filter(
    ({ to, text }) => to === "rani@example.com" && text.includes("No duets today."),
  );
  expect(notices.map(({ subject }) => subject).toSorted()).toEqual([
    expect.stringContaining("08:00"),
    expect.stringContaining("09:00"),
  ]);
  expect(await register(original.classId)).toMatchObject([{ calledOff: true }]);
});
