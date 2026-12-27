import { money } from "pakshi";
import { expect, it } from "vitest";

import { book, bookAlone, cancelVisit, join } from "../src/actions";
import { site } from "../src/site";
import { listFreeTimes, listOpenMeetings } from "../src/timetable";
import { inChennai, openSchool, placeAfter } from "./school";

const { local, student, visitor, publishClass } = await openSchool();

const timeZone = "America/Toronto";

it("keeps the price of an open booking when the teacher publishes a new one", async () => {
  const visit = await publishClass("Early voices", "2026-12-03");
  const ana = await student("ana", "GB");
  const sale = await ana.run(() => book({ ...visit, who: "Ana", timeZone }));
  await local.publish(
    "classes",
    {
      price: { GBP: money(15, "GBP"), INR: money(999, "INR") },
    },
    { id: visit.classId },
  );
  await local.pay(placeAfter(sale));
  const [paid] = await ana.run(() => Array.fromAsync(site.payments.all()));
  expect(paid?.amount.text).toBe("£10.00");
  const ben = await student("ben", "GB");
  await local.pay(placeAfter(await ben.run(() => book({ ...visit, who: "Ben", timeZone }))));
  const [next] = await ben.run(() => Array.fromAsync(site.payments.all()));
  expect(next?.amount.text).toBe("£15.00");
});

it("gives the eighth place to one of two people who pay at once", async () => {
  const evening = await publishClass("Evening voices", "2026-12-04");
  const parent = await student("parent");
  for (const who of ["Ana", "Ben", "Chitra", "Dev", "Esha", "Farah", "Gopal"])
    await local.pay(placeAfter(await parent.run(() => book({ ...evening, who, timeZone }))));

  const [hari, indu] = [await student("hari"), await student("indu")];
  const answers = await Promise.all(
    [hari, indu].map((person) => person.run(() => book({ ...evening, who: "Me", timeZone }))),
  );
  expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
  expect(answers).toContainEqual(
    expect.objectContaining({ message: "The last place has just gone. Choose another day." }),
  );
});

it("gives members two classes a month, and one back only if they cancel a day before", async () => {
  const morning = await publishClass("Morning voices", "2026-12-05");
  const meera = await student("meera", "GB");
  await local.pay(placeAfter(await meera.run(() => join({ every: "month" }))));
  const isFree = async (who: string) =>
    placeAfter(await meera.run(() => book({ ...morning, who, timeZone }))).startsWith("/you");

  expect(await isFree("Meera")).toBe(true);
  expect(await isFree("Anu")).toBe(true);
  expect(await isFree("Kavi")).toBe(false);

  const cancel = (who: string) =>
    meera.run(async () => {
      const { items } = await site.data.bookings.list({ where: { who }, limit: 1 });
      return cancelVisit({ kind: "class", id: items[0]?.id ?? "" });
    });
  await cancel("Anu");
  expect(await isFree("Kavi")).toBe(true);

  await local.advance(inChennai("2026-12-05", "10:00"));
  await cancel("Kavi");
  expect(await isFree("Tara")).toBe(false);
});

it("sends the link the day before and an hour before, and gives no money back on the last day", async () => {
  const late = await publishClass("Late voices", "2026-12-07");
  const omar = await student("omar", "CA");
  const sale = await omar.run(() => book({ ...late, who: "Omar", timeZone }));
  await local.pay(placeAfter(sale));
  const links = async () =>
    (await local.emails()).filter(
      ({ to, text }) =>
        to === "omar@example.com" && text.includes("https://zoom.example/late-voices"),
    );

  await local.advance(new Date(late.starts.getTime() - 25 * 60 * 60 * 1000));
  expect(await links()).toHaveLength(0);
  await local.advance("2 hours");
  expect(await links()).toHaveLength(1);
  await local.advance(new Date(late.starts.getTime() - 60 * 60 * 1000));
  expect(await links()).toHaveLength(2);

  const { items } = await omar.run(() => site.data.bookings.list({ limit: 1 }));
  await omar.run(() => cancelVisit({ kind: "class", id: items[0]?.id ?? "" }));
  expect(await omar.run(() => site.data.bookings.count())).toBe(0);
  const [paid] = await omar.run(() => Array.fromAsync(site.payments.all()));
  expect(paid?.status).toBe("paid");
});

const openHours = (day: string, from: string, until: string) =>
  visitor.run(() =>
    site.system.data.openHours.create({
      starts: inChennai(day, from),
      ends: inChennai(day, until),
    }),
  );

it("never books Asha twice", async () => {
  const day = "2026-12-12";
  await publishClass("Weekend voices", day);
  await openHours(day, "17:00", "20:30");
  const times = await visitor.run(listFreeTimes);
  // The class is from 18:30 to 19:30, so 18:30 and 19:15 are gone.
  expect(times.map(({ starts }) => starts)).toEqual([
    inChennai(day, "17:00"),
    inChennai(day, "17:45"),
  ]);

  const [ravi, sita] = [await student("ravi"), await student("sita")];
  const visit = { starts: inChennai(day, "17:00"), who: "Me", timeZone };
  const answers = await Promise.all(
    [ravi, sita].map((person) => person.run(() => bookAlone(visit))),
  );
  expect(answers.filter(({ ok }) => ok)).toHaveLength(1);

  // Whoever holds the time and goes back from the payment page can choose it again. Nobody else can.
  const holder = answers[0]?.ok ? ravi : sita;
  for (const person of [ravi, sita])
    expect((await person.run(listFreeTimes)).map(({ starts }) => starts)).toEqual([
      ...(person === holder ? [inChennai(day, "17:00")] : []),
      inChennai(day, "17:45"),
    ]);
  expect(await holder.run(() => bookAlone(visit))).toMatchObject({ ok: true });
});

it("takes a class off the list when a lesson has its hour", async () => {
  const day = "2026-12-13";
  await openHours(day, "18:00", "19:00");
  const tara = await student("tara");
  const visit = { starts: inChennai(day, "18:00"), who: "Tara", timeZone };
  await local.pay(placeAfter(await tara.run(() => bookAlone(visit))));
  const { classId } = await publishClass("New voices", day);

  const meetings = await visitor.run(listOpenMeetings);
  const days = meetings.filter(({ weekly }) => weekly.id === classId).map(({ starts }) => starts);
  expect(days[0]).toEqual(inChennai("2026-12-20", "18:30"));

  await local.advance(visit.starts);
  expect(await local.report("today")).not.toContainEqual(
    expect.objectContaining({ class: classId }),
  );
});

it("gives everybody their money back when Asha calls a class off", async () => {
  const off = await publishClass("Festival voices", "2026-12-16");
  const uma = await student("uma");
  await local.pay(placeAfter(await uma.run(() => book({ ...off, who: "Uma", timeZone }))));
  const callOff = (day: string) =>
    local.press("classes", "call-off", off.classId, {
      day,
      why: "I have lost my voice, of all things.",
    });
  await expect(callOff("2026-12-17")).rejects.toMatchObject({ code: "condition" });
  await callOff("2026-12-16");

  expect(await uma.run(() => site.data.bookings.count())).toBe(0);
  const [paid] = await uma.run(() => Array.fromAsync(site.payments.all()));
  expect(paid?.refunded?.text).toBe("₹800");
  const again = await uma.run(() => book({ ...off, who: "Uma", timeZone }));
  expect(again).toMatchObject({ code: "closed" });
});

it("refunds an open checkout paid after a call-off without confirming the place", async () => {
  const day = "2026-12-18";
  const evening = await publishClass("Winter voices", day);
  const mira = await student("mira", "GB");
  const checkout = placeAfter(await mira.run(() => book({ ...evening, who: "Mira", timeZone })));

  await local.press("classes", "call-off", evening.classId, { day, why: "I have lost my voice." });
  await local.pay(checkout);

  expect(await mira.run(() => site.data.bookings.count())).toBe(0);
  const [paid] = await mira.run(() => Array.fromAsync(site.payments.all()));
  expect(paid?.refunds).toMatchObject([{ amount: { text: "£10.00" } }]);

  await local.advance(evening.starts);
  const mail = (await local.emails()).filter(({ to }) => to === "mira@example.com");
  expect(mail.filter(({ subject }) => subject.startsWith("No class on"))).toMatchObject([
    {
      subject: expect.stringContaining("08:00"),
      text: expect.stringContaining("refund of £10.00"),
    },
  ]);
  expect(mail.some(({ subject }) => subject.includes("has a place"))).toBe(false);
  expect(mail.some(({ text }) => text.includes("https://zoom.example/winter-voices"))).toBe(false);
});
