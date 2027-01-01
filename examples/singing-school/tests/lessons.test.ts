import { expect, it } from "vitest";

import { openRoom } from "../src/pages";
import { site } from "../src/site";
import { inChennai, openSchool } from "./school";

const { local, student, visitor } = await openSchool();
const timeZone = "America/Toronto";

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
