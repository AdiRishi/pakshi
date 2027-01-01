import { expect, it } from "vitest";

import { bookAlone } from "../src/actions";
import { openLessons, openRoom } from "../src/pages";
import { site } from "../src/site";
import { inChennai, openSchool } from "./school";

const { local, student, visitor, publishClass, openHours } = await openSchool();
const timeZone = "America/Toronto";
const day = "2026-12-03";
await local.advance(inChennai(day, "17:45"));

it("frees the time when staff cancel an imported private lesson", async () => {
  const family = await student("vimala");
  const starts = inChennai("2026-12-10", "08:00");
  const ends = inChennai("2026-12-10", "08:45");
  const { id } = await family.run(() =>
    site.data.lessons.create({ starts, ends, who: "Mina", timeZone }),
  );
  await local.press("lessons", "cancel", id, { why: "No lesson today." });
  expect((await family.run(() => openRoom({}))).visits).toEqual([]);
  expect(await visitor.run(() => site.data.lessons.left({ starts, ends }))).toBe(1);
  const notice = (await local.emails()).find(({ text }) => text.includes("No lesson today."));
  expect(notice?.text).toContain("No payment is linked");
});

it("keeps the end of a class busy after group bookings close", async () => {
  await publishClass("Evening practice", day);
  await openHours(day, "19:15", "20:45");
  const family = await student("deepa");
  const { times } = await family.run(() => openLessons());
  expect(times).toEqual([inChennai(day, "20:00")]);
  const visit = { starts: inChennai(day, "19:15"), who: "Deepa", timeZone };
  expect(await family.run(() => bookAlone(visit))).toMatchObject({ code: "taken" });
});
