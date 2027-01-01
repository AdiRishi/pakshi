import { money } from "pakshi";
import { expect, it } from "vitest";

import { book, bookAlone, cancelVisit } from "../src/actions";
import { openRoom } from "../src/pages";
import { site } from "../src/site";
import { listFreeTimes } from "../src/timetable";
import { inChennai, openSchool, placeAfter } from "./school";

const { local, student, visitor, publishClass, openHours } = await openSchool();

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

it("keeps the singer's name on the booking and out of the payment", async () => {
  const day = "2026-12-19";
  const visit = await publishClass("Saturday voices", day);
  await openHours(day, "10:00", "10:45");
  const parent = await student("devi");
  await local.pay(placeAfter(await parent.run(() => book({ ...visit, who: "Kavin", timeZone }))));
  const alone = { starts: inChennai(day, "10:00"), who: "Kavin", timeZone };
  await local.pay(placeAfter(await parent.run(() => bookAlone(alone))));

  const room = await parent.run(() => openRoom({}));
  expect(room.visits).toMatchObject([{ who: "Kavin" }, { who: "Kavin" }]);
  const payments = await parent.run(() => Array.fromAsync(site.payments.all()));
  expect(payments.map(({ title }) => title)).toEqual([
    expect.stringMatching(/^Saturday voices, Saturday/u),
    expect.stringMatching(/^A lesson alone, Friday/u),
  ]);
});

it("confirms the last place only for the family that won the hold and paid", async () => {
  const evening = await publishClass("Evening voices", "2026-12-04");
  await local.publish("classes", { places: 3 }, { id: evening.classId });
  const parent = await student("parent");
  for (const who of ["Ana", "Ben"])
    await local.pay(placeAfter(await parent.run(() => book({ ...evening, who, timeZone }))));

  const hari = await student("hari");
  const indu = await student("indu");
  const [one, two] = await Promise.all([
    hari.run(() => book({ ...evening, who: "Hari", timeZone })),
    indu.run(() => book({ ...evening, who: "Indu", timeZone })),
  ]);
  const [winner, loser] = one.ok ? [hari, indu] : [indu, hari];
  expect([one, two].map((answer) => (answer.ok ? "held" : answer.code)).sort()).toEqual([
    "full",
    "held",
  ]);
  const room = () => openRoom({});
  expect((await winner.run(room)).visits).toEqual([]);
  await local.pay(placeAfter(one.ok ? one : two));
  expect((await winner.run(room)).visits).toMatchObject([
    { title: "Evening voices", who: one.ok ? "Hari" : "Indu", starts: evening.starts },
  ]);
  expect((await loser.run(room)).visits).toEqual([]);
  expect(await loser.run(() => Array.fromAsync(site.payments.all()))).toEqual([]);
});

it("keeps group hours unavailable and lets only the holder retry a private lesson", async () => {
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

it("refunds both families in their original currencies and keeps the cancelled class closed", async () => {
  const off = await publishClass("Festival voices", "2026-12-16");
  const uma = await student("uma");
  const kai = await student("kai", "GB");
  await local.pay(placeAfter(await uma.run(() => book({ ...off, who: "Uma", timeZone }))));
  await local.pay(placeAfter(await kai.run(() => book({ ...off, who: "Kai", timeZone }))));
  const callOff = (day: string) =>
    local.press("classes", "call-off", off.classId, { day, why: "Asha has lost her voice." });
  await expect(callOff("2026-12-17")).rejects.toMatchObject({ code: "condition" });
  await callOff("2026-12-16");

  const payments = () => Array.fromAsync(site.payments.all());
  expect(await uma.run(payments)).toMatchObject([
    { refunds: [{ amount: { currency: "INR", minorUnits: 80000 } }] },
  ]);
  expect(await kai.run(payments)).toMatchObject([
    { refunds: [{ amount: { currency: "GBP", minorUnits: 1000 } }] },
  ]);
  for (const family of [uma, kai])
    expect((await family.run(() => openRoom({}))).visits).toEqual([]);
  expect(await uma.run(() => book({ ...off, who: "Uma", timeZone }))).toMatchObject({
    code: "closed",
  });
});

it("explains an early cancellation when a phone booking has no linked payment", async () => {
  const meeting = await publishClass("Phone booking", "2026-12-03");
  const family = await student("asha");
  const { id } = await family.run(() =>
    site.data.bookings.create({ ...meeting, who: "Mina", timeZone }),
  );
  const room = () => family.run(() => openRoom({}));
  const { visits } = await room();
  const answer = await family.run(() => cancelVisit({ kind: "class", id }));
  expect(answer).toMatchObject({
    ok: true,
    value: expect.stringContaining("No payment is linked"),
  });
  expect(visits).toMatchObject([
    { id, cancellation: expect.stringContaining("No payment is linked") },
  ]);
  expect((await room()).visits).toEqual([]);
});
