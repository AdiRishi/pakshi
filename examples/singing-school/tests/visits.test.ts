import { expect, it } from "vitest";

import { startMembership } from "../src/membership";
import { site } from "../src/site";
import {
  bookLesson,
  bookPlace,
  cancelPlace,
  listFreeTimes,
  listOpenMeetings,
} from "../src/timetable";
import { inChennai, openSchool, payAt } from "./school";

const { local, student, visitor, publishClass } = await openSchool();

const timeZone = "America/Toronto";

it("gives the eighth place to one of two people who pay at once", async () => {
  const evening = await publishClass("Evening voices", "2026-12-04");
  const parent = await student("parent");
  for (const who of ["Ana", "Ben", "Chitra", "Dev", "Esha", "Farah", "Gopal"])
    await local.pay(payAt(await parent.run(() => bookPlace({ ...evening, who, timeZone }))));

  const [hari, indu] = [await student("hari"), await student("indu")];
  const answers = await Promise.all(
    [hari, indu].map((person) => person.run(() => bookPlace({ ...evening, who: "Me", timeZone }))),
  );
  expect(answers.filter((answer) => "url" in answer)).toHaveLength(1);
  expect(answers).toContainEqual({ problem: "The last place has just gone. Choose another day." });
});

it("gives members two classes a month, and one back only if they cancel a day before", async () => {
  const morning = await publishClass("Morning voices", "2026-12-05");
  const meera = await student("meera", "GB");
  await local.pay((await meera.run(() => startMembership("month"))).url);
  const book = (who: string) => meera.run(() => bookPlace({ ...morning, who, timeZone }));
  const isFree = async (who: string) => payAt(await book(who)).includes("/you");

  expect(await isFree("Meera")).toBe(true);
  expect(await isFree("Anu")).toBe(true);
  expect(await isFree("Kavi")).toBe(false);

  const cancel = (who: string) =>
    meera.run(async () => {
      const { items } = await site.data.bookings.mine.list({ where: { who }, limit: 1 });
      return cancelPlace(items[0]?.id ?? "");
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
  const sale = await omar.run(() => bookPlace({ ...late, who: "Omar", timeZone }));
  await local.pay(payAt(sale));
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

  const { items } = await omar.run(() => site.data.bookings.mine.list({ limit: 1 }));
  await omar.run(() => cancelPlace(items[0]?.id ?? ""));
  expect(await omar.run(() => site.data.bookings.mine.count())).toBe(0);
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
    [ravi, sita].map((person) => person.run(() => bookLesson(visit))),
  );
  expect(answers.filter((answer) => "url" in answer)).toHaveLength(1);

  // Whoever holds the time and goes back from the payment page can choose it again. Nobody else can.
  const holder = answers[0] && "url" in answers[0] ? ravi : sita;
  for (const person of [ravi, sita])
    expect((await person.run(listFreeTimes)).map(({ starts }) => starts)).toEqual([
      ...(person === holder ? [inChennai(day, "17:00")] : []),
      inChennai(day, "17:45"),
    ]);
  expect(await holder.run(() => bookLesson(visit))).toHaveProperty("url");
});

it("takes a class off the list when a lesson has its hour", async () => {
  const day = "2026-12-13";
  await openHours(day, "18:00", "19:00");
  const tara = await student("tara");
  const visit = { starts: inChennai(day, "18:00"), who: "Tara", timeZone };
  await local.pay(payAt(await tara.run(() => bookLesson(visit))));
  const { classId } = await publishClass("New voices", day);

  const meetings = await visitor.run(listOpenMeetings);
  const days = meetings.filter(({ weekly }) => weekly.id === classId).map(({ starts }) => starts);
  expect(days[0]).toEqual(inChennai("2026-12-20", "18:30"));
});

it("gives everybody their money back when Asha calls a class off", async () => {
  const off = await publishClass("Festival voices", "2026-12-16");
  const uma = await student("uma");
  await local.pay(payAt(await uma.run(() => bookPlace({ ...off, who: "Uma", timeZone }))));
  await local.press("classes", "call-off", off.classId, {
    day: "2026-12-16",
    why: "I have lost my voice, of all things.",
  });

  expect(await uma.run(() => site.data.bookings.mine.count())).toBe(0);
  const [paid] = await uma.run(() => Array.fromAsync(site.payments.all()));
  expect(paid?.refunded?.text).toBe("₹800");
  const again = await uma.run(() => bookPlace({ ...off, who: "Uma", timeZone }));
  expect(again).toEqual({ problem: "This class isn’t open any more. Choose another day." });
});
