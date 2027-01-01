import { expect, it } from "vitest";

import { book, bookAlone } from "../src/actions";
import { openLessons } from "../src/pages";
import { listOpenMeetings } from "../src/timetable";
import { inChennai, openSchool, placeAfter } from "./school";

const { local, student, visitor, publishClass, openHours } = await openSchool();
const timeZone = "America/Toronto";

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

it("keeps a booked class time busy after a timetable move until the class is called off", async () => {
  const day = "2026-12-17";
  const { classId } = await publishClass("Choir", "2026-12-10");
  const starts = inChennai(day, "18:30");
  const singer = await student("lina");
  const sale = await singer.run(() => book({ classId, starts, who: "Lina", timeZone }));
  await local.pay(placeAfter(sale));

  await local.publish("classes", { lastDay: "2026-12-10" }, { id: classId });
  await publishClass("Choir", "2026-12-18");
  await openHours(day, "18:30", "20:45");

  const pupil = await student("meera");
  const visit = { starts, who: "Meera", timeZone };
  expect(await pupil.run(() => bookAlone(visit))).toMatchObject({ code: "taken" });
  const { times } = await pupil.run(() => openLessons());
  expect(times).not.toContainEqual(inChennai(day, "19:15"));
  expect(times).toContainEqual(inChennai(day, "20:00"));

  await local.press("classes", "call-off", classId, { day, why: "No choir today." });
  expect((await pupil.run(() => openLessons())).times).toContainEqual(starts);
  expect(await pupil.run(() => bookAlone(visit))).toMatchObject({ ok: true });
});
