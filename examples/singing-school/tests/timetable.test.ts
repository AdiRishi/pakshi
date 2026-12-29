import { expect, it } from "vitest";

import { bookAlone } from "../src/actions";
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
