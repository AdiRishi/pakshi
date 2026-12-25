import { money } from "pakshi";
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
import { openSchool, payAt } from "./school";

const { local, dayAhead, student, visitor, publishClass } = await openSchool();

const timeZone = "America/Toronto";

it("gives the eighth place to one of two people who pay at once", async () => {
  const evening = await publishClass("Evening voices", 3);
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

it("gives members two classes a month, and a place back when they cancel in time", async () => {
  const morning = await publishClass("Morning voices", 4);
  const meera = await student("meera", "GBP");
  await local.pay((await meera.run(() => startMembership("month"))).url);
  const book = (who: string) => meera.run(() => bookPlace({ ...morning, who, timeZone }));
  const isFree = async (who: string) => payAt(await book(who)).includes("/you");

  expect(await isFree("Meera")).toBe(true);
  expect(await isFree("Anu")).toBe(true);
  expect(await isFree("Kavi")).toBe(false);

  const { items } = await meera.run(() => site.data.bookings.mine.list({ where: { who: "Anu" } }));
  await meera.run(() => cancelPlace(items[0]?.id ?? ""));
  expect(await isFree("Kavi")).toBe(true);
});

it("sends the link the day before and an hour before, and gives no money back on the last day", async () => {
  const late = await publishClass("Late voices", 6);
  const omar = await student("omar", "GBP");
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

  const { items } = await omar.run(() => site.data.bookings.mine.list());
  await omar.run(() => cancelPlace(items[0]?.id ?? ""));
  expect(await omar.run(() => site.data.bookings.mine.count())).toBe(0);
  const payments = await omar.run(() => site.data.ledger.list({ where: { kind: "Back" } }));
  expect(payments.items.filter(({ pounds }) => pounds)).toHaveLength(0);
});

it("never books Asha twice", async () => {
  const day = await dayAhead(9);
  const at = (time: string) => visitor.run(async () => site.at(day, time));
  await publishClass("Weekend voices", 9);
  await visitor.run(async () =>
    site.data.openHours.create({ starts: site.at(day, "17:00"), ends: site.at(day, "20:30") }),
  );
  const times = await visitor.run(listFreeTimes);
  // The class is from 18:30 to 19:30, so 18:30 and 19:15 are gone.
  expect(times.map(({ starts }) => starts)).toEqual([await at("17:00"), await at("17:45")]);

  const [asked, alsoAsked] = [await student("ravi"), await student("sita")];
  const visit = { starts: await at("17:00"), who: "Me", timeZone };
  const answers = await Promise.all(
    [asked, alsoAsked].map((person) => person.run(() => bookLesson(visit))),
  );
  expect(answers.filter((answer) => "url" in answer)).toHaveLength(1);
});

it("takes a class off the list when a lesson has its hour", async () => {
  const day = await dayAhead(10);
  await visitor.run(async () =>
    site.data.openHours.create({ starts: site.at(day, "18:00"), ends: site.at(day, "19:00") }),
  );
  const tara = await student("tara");
  const starts = await visitor.run(async () => site.at(day, "18:00"));
  await local.pay(payAt(await tara.run(() => bookLesson({ starts, who: "Tara", timeZone }))));
  const weekly = await publishClass("New voices", 10);

  const meetings = await visitor.run(listOpenMeetings);
  const ofNew = meetings.filter(({ weekly: { id } }) => id === weekly.classId);
  expect(ofNew.map(({ starts: meets }) => meets)).not.toContainEqual(weekly.starts);
  expect(ofNew.length).toBeGreaterThan(0);
});

it("gives everybody their money back when Asha calls a class off", async () => {
  const off = await publishClass("Festival voices", 13);
  const uma = await student("uma");
  await local.pay(payAt(await uma.run(() => bookPlace({ ...off, who: "Uma", timeZone }))));
  await local.press("classes", "call-off", off.classId, {
    day: await dayAhead(13),
    why: "I have lost my voice, of all things.",
  });

  expect(await uma.run(() => site.data.bookings.mine.count())).toBe(0);
  const { items } = await uma.run(() => site.data.ledger.list({ where: { kind: "Back" } }));
  expect(items.map(({ rupees }) => rupees?.minor)).toContain(money(800, "INR").minor);
  const again = await uma.run(() => bookPlace({ ...off, who: "Uma", timeZone }));
  expect(again).toEqual({ problem: "This class isn’t open any more. Choose another day." });
});
