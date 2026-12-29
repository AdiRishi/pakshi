import { expect, it } from "vitest";

import { buy, send } from "../src/actions";
import { listHomework } from "../src/homework";
import { openSchool, placeAfter } from "./school";

const { local, student } = await openSchool({ courses: true });

it("lets only the submitting student download their recording", async () => {
  const [chitra, dev] = [await student("chitra"), await student("dev")];
  await local.pay(placeAfter(await chitra.run(() => buy({ slug: "first-steps" }))));
  const recording = new File(["la"], "la.mp3", { type: "audio/mpeg" });
  const homework = { who: "Chitra", note: "The end is hard", recording };
  expect(await dev.run(() => send(homework))).toMatchObject({ code: "not_a_student" });
  expect(await chitra.run(() => send(homework))).toMatchObject({ ok: true });

  const [sent] = await chitra.run(listHomework);
  expect(await dev.run(listHomework)).toEqual([]);
  expect.assert(sent);
  const recordingUrl = sent.recording.url;
  expect(await (await chitra.fetch(recordingUrl)).text()).toBe("la");
  const asDev = await dev.fetch(recordingUrl);
  expect(asDev.ok).toBe(false);
});

it("leaves empty feedback unanswered until the teacher corrects it", async () => {
  const anu = await student("anu");
  await local.pay(placeAfter(await anu.run(() => buy({ slug: "first-steps" }))));
  const recording = new File(["sa"], "sa.mp3", { type: "audio/mpeg" });
  await anu.run(() => send({ who: "Anu", recording }));
  const [homework] = await anu.run(listHomework);
  expect.assert(homework);
  const answer = (text: string) => local.press("homework", "answer", homework.id, { answer: text });
  await expect(answer("   ")).rejects.toMatchObject({ code: "condition" });
  expect(await anu.run(listHomework)).toMatchObject([{ answered: false, answer: null }]);

  await answer("Hold the last note a little longer.");
  expect(await anu.run(listHomework)).toMatchObject([
    { answered: true, answer: "Hold the last note a little longer." },
  ]);
});
