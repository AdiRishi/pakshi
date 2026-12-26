import { expect, it } from "vitest";

import { buyCourse } from "../src/courses";
import { listHomework, sendHomework } from "../src/homework";
import { site } from "../src/site";
import { openSchool } from "./school";

const { local, student } = await openSchool();

it("keeps homework between the student and Asha, and forgets it after a year", async () => {
  const [chitra, dev] = [await student("chitra"), await student("dev")];
  await local.pay((await chitra.run(() => buyCourse("first-steps"))).url);
  const recording = new File(["la"], "la.mp3", { type: "audio/mpeg" });
  const send = () => sendHomework({ who: "Chitra", note: "The end is hard", recording });
  expect(await dev.run(send)).toMatch(/for students/);
  expect(await chitra.run(send)).toBeNull();

  const [sent] = await chitra.run(listHomework);
  expect(await dev.run(listHomework)).toEqual([]);
  const link = new URL(sent?.recording.url ?? "");
  const asDev = await dev.fetch(`/${link.pathname.slice(1)}${link.search}`);
  expect(asDev.ok).toBe(false);

  // Nobody stays signed in for a year, so count what is stored.
  const stored = () => dev.run(() => site.system.data.homework.count());
  await local.advance("364 days");
  expect(await stored()).toBe(1);
  await local.advance("2 days");
  expect(await stored()).toBe(0);
  // The clock stops on each day of the year, which takes a slow computer a minute.
}, 180_000);
