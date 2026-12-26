import { expect, it } from "vitest";

import { buy, send } from "../src/actions";
import { listHomework } from "../src/homework";
import { site } from "../src/site";
import { openSchool, placeAfter } from "./school";

const { local, student } = await openSchool();

it("keeps homework between the student and Asha, and forgets it after a year", async () => {
  const [chitra, dev] = [await student("chitra"), await student("dev")];
  await local.pay(placeAfter(await chitra.run(() => buy({ slug: "first-steps" }))));
  const recording = new File(["la"], "la.mp3", { type: "audio/mpeg" });
  const homework = { who: "Chitra", note: "The end is hard", recording };
  expect(await dev.run(() => send(homework))).toMatchObject({ code: "not_a_student" });
  expect(await chitra.run(() => send(homework))).toMatchObject({ ok: true });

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
